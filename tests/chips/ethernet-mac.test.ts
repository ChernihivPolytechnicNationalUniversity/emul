/**
 * The STM32's Ethernet MAC with its DMA, and the LAN8742A on the Nucleo-F429ZI's RMII, driven by
 * register writes (RM0090 §33). ST's own driver on the same model is in board-ethernet.test.ts, the unique ID
 * firmware makes its MAC address from in stm32-factory.test.ts.
 */
import { describe, expect, it } from "vitest"
import * as chips from "@/mcu/chip"
import { ETH_BASE, ETH_IRQ, type EthEvent, type RmiiPads } from "@/mcu/periph/eth"
import { NEGOTIATION_S } from "@/mcu/periph/lan8742a"
import { bareStm32 } from "../lib/bare-stm32"

const PADS: RmiiPads = { refClk: "PA1", mdio: "PA2", mdc: "PC1", crsDv: "PA7", rxd0: "PC4", rxd1: "PC5", txEn: "PG11", txd0: "PG13", txd1: "PB13" }
const RCC_AHB1ENR = 0x40023830, RCC_APB2ENR = 0x40023844, SYSCFG_PMC = 0x40013804
const [MACCR, MACFFR, MACMIIAR, MACMIIDR, MACA0HR, MACA0LR] = [0, 4, 0x10, 0x14, 0x40, 0x44].map((o) => ETH_BASE + o)
const [DMABMR, DMATPDR, DMARPDR, DMARDLAR, DMATDLAR, DMASR, DMAOMR, DMAIER, DMAMFBOCR] = [0, 4, 8, 12, 16, 20, 24, 28, 32].map((o) => ETH_BASE + 0x1000 + o)
const FES = 1 << 14, IPCO = 1 << 10, TE = 1 << 3, RE = 1 << 2, LOOPBACK = 1 << 12
const RX_DMA = 1 << 1, TX_DMA = 1 << 13
const OWN = 0x80000000, TX_FRAME = (7 << 28) | (1 << 20), CHAINED = 1 << 14
const RS = 1 << 6, NIS = 1 << 16, RBUS = 1 << 7, FBES = 1 << 13
const TX = 0x20001000, RX = 0x20002000, DATA = 0x20003000, ROOM = 0x20004000
const MINE = [0x02, 0x4e, 0x55, 1, 2, 3]
const OTHER = [0x02, 0x4e, 0x55, 9, 9, 9]

const words = (bytes: number[] | Uint8Array) => Array.from({ length: Math.ceil(bytes.length / 4) }, (_, i) => [0, 1, 2, 3].reduce((w, b) => w | (bytes[i * 4 + b] ?? 0) << (8 * b), 0) >>> 0)

function board(chip = chips.STM32F429ZI) {
  const t = bareStm32(chip)
  const { mcu, write, read, set, run } = t
  const pad = (name: string) => {
    const [port, pin] = [0x40020000 + (name.charCodeAt(1) - 65) * 0x400, Number(name.slice(2))]
    set(RCC_AHB1ENR, 1 << (name.charCodeAt(1) - 65))
    set(port, 2 << (2 * pin))
    set(port + (pin > 7 ? 0x24 : 0x20), 11 << (4 * (pin & 7)))
  }
  const phy = (reg: number, value?: number) => {
    if (value !== undefined) write(MACMIIDR, value)
    write(MACMIIAR, (reg << 6) | (2 << 2) | (value === undefined ? 0 : 2) | 1)
    run(1e-4)
    expect(read(MACMIIAR) & 1).toBe(0)
    return read(MACMIIDR)
  }
  const events: EthEvent[] = []
  const heard = () => (events.push(...mcu.drainEthEvents()), events)
  return {
    ...t,
    phy,
    pads(rmii = true) {
      set(RCC_APB2ENR, 1 << 14)
      set(RCC_AHB1ENR, 7 << 25)
      if (rmii) set(SYSCFG_PMC, 1 << 23)
      Object.values(PADS).forEach(pad)
    },
    softReset() {
      set(DMABMR, 1)
      run(1e-4)
      return (read(DMABMR) & 1) === 0
    },
    /** Up to a link and both directions running, two receive descriptors in a chain. */
    up(cr = 0) {
      this.pads()
      expect(this.softReset()).toBe(true)
      mcu.ethCommand({ kind: "link", partner: "auto" })
      run(NEGOTIATION_S + 0.01)
      write(MACA0HR, MINE[4] | (MINE[5] << 8))
      write(MACA0LR, words(MINE)[0])
      for (let i = 0; i < 2; i++) this.rx(i)
      write(DMARDLAR, RX)
      write(DMATDLAR, TX)
      write(MACCR, FES | TE | RE | cr)
      write(DMAOMR, RX_DMA | TX_DMA)
    },
    rx(i: number, size = 1536) {
      write(RX + i * 16 + 4, CHAINED | size)
      write(RX + i * 16 + 8, ROOM + i * 0x600)
      write(RX + i * 16 + 12, RX + (i ^ 1) * 16)
      write(RX + i * 16, OWN)
    },
    /** One frame over the given pieces of it, a descriptor each. */
    send(frame: number[], flags = 0, cut = frame.length) {
      words(frame).forEach((w, i) => write(DATA + 4 * i, w))
      const pieces = cut < frame.length ? [[0, cut], [cut, frame.length - cut]] : [[0, frame.length]]
      pieces.forEach(([from, n], i) => {
        write(TX + i * 16 + 4, n)
        write(TX + i * 16 + 8, DATA + from)
        write(TX + i * 16 + 12, TX + ((i + 1) % 4) * 16)
      })
      // The first one is given to the DMA last, as a driver must.
      for (let i = pieces.length - 1; i >= 0; i--)
        write(TX + i * 16, OWN | (1 << 20) | flags | (i ? 0 : 1 << 28) | (i === pieces.length - 1 ? (1 << 29) | (1 << 30) : 0))
      write(DMATPDR, 0)
    },
    arrive: (frame: number[]) => mcu.ethCommand({ kind: "frame", frame: Uint8Array.from(frame) }),
    memory: (at: number, n: number) => Array.from({ length: n }, (_, i) => mcu.bus.read(at + i, 1)),
    frames: () => heard().filter((e) => e.kind === "frame").map((e) => [...e.frame]),
    links: () => heard().filter((e) => e.kind === "link").map((e) => e.mbps),
  }
}
type Board = ReturnType<typeof board>
function nucleo(): Board {
  const b = board()
  b.mcu.ethCommand({ kind: "phy", pads: PADS })
  return b
}
const plain = (to = MINE, n = 60) => [...to, ...OTHER, 0x88, 0xb5, ...Array.from({ length: n - 14 }, (_, i) => i & 255)]
/** A UDP datagram of 4 bytes with both checksums left at zero. */
const udp = (to = OTHER) => [...to, ...MINE, 8, 0, 0x45, 0, 0, 32, 0, 0, 0, 0, 64, 17, 0, 0, 10, 0, 0, 1, 10, 0, 0, 2, 0x1e, 0x61, 0x1e, 0x61, 0, 12, 0, 0, 1, 2, 3, 4]
/** Ones' complement sum of a range, 0xffff where a checksum in it is right. */
const summed = (b: number[], from: number, to: number, sum = 0) => {
  for (let i = from; i < to; i += 2) sum += (b[i] << 8) | (b[i + 1] ?? 0)
  while (sum > 0xffff) sum = (sum & 0xffff) + (sum >>> 16)
  return sum
}

describe("Ethernet MAC and its PHY", () => {
  it("leaves its reset only with the 50 MHz of the PHY on REF_CLK, in RMII", () => {
    const b = nucleo()
    b.pads(false)
    expect(b.softReset()).toBe(false)
    b.set(SYSCFG_PMC, 1 << 23)
    expect(b.softReset()).toBe(true)
    const alone = board()
    alone.pads()
    expect(alone.softReset(), "no PHY on the board").toBe(false)
  })
  it("reads the LAN8742A over MDIO, and pulled-up ones where no PHY answers", () => {
    const b = nucleo()
    b.pads()
    expect([b.phy(2), b.phy(3)]).toEqual([0x0007, 0xc131])
    b.write(MACMIIAR, (3 << 11) | (2 << 6) | (2 << 2) | 1)
    b.run(1e-4)
    expect(b.read(MACMIIDR)).toBe(0xffff)
  })
  it("agrees on 100 full or, with a 10BASE-T end, 10 half, and holds a loss until BSR is read", () => {
    const b = nucleo()
    b.pads()
    const link = () => [b.phy(1) & 4, b.phy(1) & 4, b.phy(31) & 0x101c]
    b.mcu.ethCommand({ kind: "link", partner: "auto" })
    b.run(1)
    expect(link()).toEqual([0, 0, 0])
    b.run(0.6)
    expect(link()).toEqual([0, 4, 0x1018])
    b.mcu.ethCommand({ kind: "link", partner: null })
    expect(link()).toEqual([0, 0, 0])
    b.mcu.ethCommand({ kind: "link", partner: "10-half" })
    b.run(1.6)
    expect(link()).toEqual([0, 4, 0x1004])
    expect(b.links().filter((m) => m !== null)).toEqual([100, 10])
  })
  it("is on the F407, F429, F746 and F767 (DS11532 Table 2), not on the F405", () => {
    expect(Object.entries(chips).filter(([, c]) => typeof c === "object" && "ethernet" in c && c.ethernet).map(([name]) => name).sort()).toEqual(["STM32F407VG", "STM32F407ZG", "STM32F429ZI", "STM32F746IG", "STM32F767ZI"])
  })
})

describe("Ethernet MAC transmit", () => {
  it("gathers a frame from several buffers, pads it and gives the descriptors back after its wire time", () => {
    const b = nucleo()
    b.up()
    b.send(plain(OTHER, 40), 0, 17)
    b.run(2e-6)
    expect(b.frames()).toEqual([])
    b.run(20e-6)
    expect(b.frames()).toEqual([[...plain(OTHER, 40), ...Array(20).fill(0)]])
    expect([b.read(TX) & OWN, b.read(TX + 16) & OWN, b.read(DMASR) & 1]).toEqual([0, 0, 1])
  })
  it("goes back to the list's start after an end-of-ring descriptor that is marked chained too", () => {
    const b = nucleo()
    b.up()
    const frames = [plain(OTHER, 60), plain(OTHER, 64)]
    for (const frame of frames) {
      words(frame).forEach((w, i) => b.write(DATA + 4 * i, w))
      b.write(TX + 4, frame.length)
      b.write(TX + 8, DATA)
      b.write(TX + 12, 0)
      b.write(TX, OWN | TX_FRAME | (1 << 21))
      b.write(DMATPDR, 0)
      b.run(20e-6)
    }
    expect(b.frames()).toEqual(frames)
  })
  it("inserts the IPv4 and UDP checksums when asked, and leaves the frame alone when not", () => {
    const b = nucleo()
    b.up()
    b.send(udp())
    b.run(50e-6)
    b.write(DMATDLAR, TX)
    b.send(udp(), 3 << 22)
    b.run(50e-6)
    const [as, done] = b.frames()
    expect(as.slice(0, 46)).toEqual(udp())
    expect(summed(done, 14, 34)).toBe(0xffff)
    expect(summed(done, 26, 46, 17 + 12)).toBe(0xffff)
  })
  it("sends nothing at a speed the link does not have", () => {
    const b = nucleo()
    b.up()
    b.write(MACCR, TE | RE)
    b.send(plain(OTHER))
    b.arrive(plain())
    b.run(1e-3)
    expect(b.frames()).toEqual([])
    expect(b.read(RX) & OWN).not.toBe(0)
  })
  it("stops with a bus error on a buffer in the CCM, which its DMA cannot reach", () => {
    const b = nucleo()
    b.up()
    b.send(plain(OTHER))
    b.run(1e-3)
    b.write(DMATDLAR, TX)
    b.write(TX + 8, 0x10000000)
    b.write(TX, OWN | TX_FRAME)
    b.write(DMATPDR, 0)
    expect(b.read(DMASR) & FBES).toBe(FBES)
  })
})

describe("Ethernet MAC receive", () => {
  it("puts the frame and its FCS in memory, tells the length and raises the interrupt", () => {
    const b = nucleo()
    b.up()
    b.write(DMAIER, NIS | RS)
    b.arrive(plain())
    expect(b.memory(ROOM, 60)).toEqual(plain())
    const status = b.read(RX)
    expect(status & OWN).toBe(0)
    expect((status >>> 16) & 0x3fff).toBe(64)
    expect(status & 0x300).toBe(0x300)
    expect(b.read(DMASR) & (NIS | RS)).toBe(NIS | RS)
    expect(b.pending(ETH_IRQ)).toBe(true)
    b.write(DMASR, NIS | RS)
    expect(b.read(DMASR) & (NIS | RS)).toBe(0)
  })
  it("takes its own address and broadcasts, others only when promiscuous", () => {
    const b = nucleo()
    b.up()
    b.arrive(plain(OTHER))
    expect(b.read(RX) & OWN).not.toBe(0)
    b.arrive(plain(Array(6).fill(255)))
    expect(b.read(RX) & OWN).toBe(0)
    b.write(MACFFR, 1)
    b.arrive(plain(OTHER))
    expect(b.read(RX + 16) & OWN).toBe(0)
  })
  it("spreads a long frame over the descriptors", () => {
    const b = nucleo()
    b.up()
    for (let i = 0; i < 2; i++) b.rx(i, 100)
    b.arrive(plain(MINE, 150))
    expect([b.read(RX) & 0x300, b.read(RX + 16) & 0x300]).toEqual([0x200, 0x100])
    expect([...b.memory(ROOM, 100), ...b.memory(ROOM + 0x600, 50)]).toEqual(plain(MINE, 150))
  })
  it("goes back to the list's start after an end-of-ring descriptor that is marked chained too", () => {
    const b = nucleo()
    b.up()
    b.write(RX + 16 + 4, CHAINED | (1 << 15) | 1536)
    b.write(RX + 16 + 12, 0)
    for (let i = 0; i < 2; i++) b.arrive(plain())
    b.write(RX, OWN)
    b.arrive(plain(MINE, 80))
    expect(b.memory(ROOM, 80)).toEqual(plain(MINE, 80))
  })
  it("without a free descriptor counts the loss and suspends, and the next frame resumes it", () => {
    const b = nucleo()
    b.up()
    for (let i = 0; i < 3; i++) b.arrive(plain())
    expect(b.read(DMASR) & RBUS).toBe(RBUS)
    expect(b.read(DMAMFBOCR) & 0xffff).toBe(1)
    expect(b.read(DMAMFBOCR), "cleared by the read").toBe(0)
    b.rx(0)
    b.arrive(plain())
    expect(b.read(RX) & OWN).toBe(0)
    b.rx(1)
    b.write(DMARPDR, 0)
    b.arrive(plain())
    expect(b.read(RX + 16) & OWN).toBe(0)
  })
  it("drops a datagram with a wrong checksum when it checks them", () => {
    const b = nucleo()
    b.up(IPCO)
    b.arrive(udp(MINE))
    expect(b.read(RX) & OWN).not.toBe(0)
    b.up(LOOPBACK | IPCO)
    b.send(udp(MINE), 3 << 22) // its own checksums, back through the loopback
    b.run(50e-6)
    expect(b.read(RX) & OWN).toBe(0)
  })
  it("hears nothing without the cable", () => {
    const b = nucleo()
    b.up()
    b.mcu.ethCommand({ kind: "link", partner: null })
    b.arrive(plain())
    expect(b.read(RX) & OWN).not.toBe(0)
  })
})
