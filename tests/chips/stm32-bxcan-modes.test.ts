/**
 * bxCAN operating modes (RM0090 §32.4, §32.5.2): the INRQ/INAK and SLEEP/SLAK handshake HAL_CAN_Init
 * and HAL_CAN_Start wait on, and the rule that leaving initialization needs 11 recessive bits on
 * CANRX — met by a high CANRX pad, or in loopback where the pin is disregarded.
 */
import { describe, expect, it } from "vitest"
import { symbolize } from "@/debug/disasm"
import { boardFromObject, DebugController } from "@/debug/session"
import { STM32F407VG, STM32F411CE, STM32F429ZI, STM32F446RE, STM32F746IG, STM32F767ZI } from "@/mcu/chip"
import { bareStm32 } from "../lib/bare-stm32"
import { Stm32 } from "@/mcu/stm32f429"

const RCC_AHB1ENR = 0x40023830
const RCC_APB1ENR = 0x40023840
const GPIOA = 0x40020000
const MCR = 0x00
const MSR = 0x04
const TSR = 0x08
const BTR = 0x1c
const TI0R = 0x180
const FMR = 0x200
const INAK = 1 << 0
const SLAK = 1 << 1
const LBKM = 1 << 30

const CELLS = [
  ...[STM32F407VG, STM32F429ZI, STM32F446RE, STM32F746IG].map((chip) => ({ chip, name: "CAN1", base: 0x40006400, bit: 25, pin: 11, af: 9, banks: 28, fmr: 0x2a1c0e01, fmrMask: 0xffffffff })),
  { chip: STM32F767ZI, name: "CAN3", base: 0x40003400, bit: 13, pin: 8, af: 11, banks: 14, fmr: 1, fmrMask: 1 },
]

function soc({ chip, base, bit, pin, af }: typeof CELLS[number], clocked = true) {
  const { mcu, run } = bareStm32(chip)
  run(2e-3)
  const { bus } = mcu
  bus.write32(RCC_AHB1ENR, bus.read32(RCC_AHB1ENR) | 1)
  if (clocked) bus.write32(RCC_APB1ENR, bus.read32(RCC_APB1ENR) | (1 << bit))
  const rxPad = (pull: 1 | 2) => {
    const shift = 2 * pin
    const afShift = 4 * (pin - 8)
    bus.write32(GPIOA, (bus.read32(GPIOA) & ~(3 << shift)) | (2 << shift))
    bus.write32(GPIOA + 0x0c, (bus.read32(GPIOA + 0x0c) & ~(3 << shift)) | (pull << shift))
    bus.write32(GPIOA + 0x24, (bus.read32(GPIOA + 0x24) & ~(0xf << afShift)) | (af << afShift))
  }
  return { mcu, run, w: (offset: number, value: number) => bus.write32(base + offset, value), r: (offset: number) => bus.read32(base + offset), rxPad }
}

describe("STM32 bxCAN modes (RM0410 pp. 80, 190, 1516, 1536–1546, 1552–1555, DS11532 p. 89, RM0390 pp. 139, 146, 1018–1021, 1038–1057, DS10693 p. 58)", () => {
  it("is asleep with its reset values, and enters initialization on INRQ", () => {
    const debug = new DebugController({ setRunning() {}, reveal() {} })
    for (const cell of CELLS) {
      const { w, r } = soc(cell)
      debug.sync([boardFromObject({ id: "U1" }, cell.chip.id)])
      expect.soft(symbolize([], cell.base, debug.peripheralWindows("U1")), `${cell.chip.name}: debugger label`).toBe(`<${cell.name}>`)
      expect.soft(r(MSR) & 3, `${cell.chip.name}: SLAK after reset`).toBe(SLAK)
      expect.soft([r(BTR), (r(FMR) & cell.fmrMask) >>> 0], `${cell.chip.name}: BTR, FMR`).toEqual([0x01230000, cell.fmr])
      const last = 0x244 + 8 * (cell.banks - 1)
      w(last, 0x1234)
      w(last + 8, 0x5678)
      expect.soft([r(last), r(last + 8)], `${cell.chip.name}: final filter and next offset`).toEqual([0x1234, 0])
      w(0x21c, 0xffffffff)
      expect.soft(r(0x21c), `${cell.chip.name}: filter banks`).toBe(2 ** cell.banks - 1)
      expect.soft(r(TSR) >>> 26, `${cell.chip.name}: three empty mailboxes`).toBe(7)
      w(MCR, (r(MCR) & ~2) | 1)
      expect.soft(r(MSR) & 3, `${cell.chip.name}: INAK, SLAK cleared`).toBe(INAK)
    }
  })

  it("leaves initialization only with CANRX recessive or in loopback (RM0390 pp. 1021–1024, 1034–1035, 1040–1041, 1048)", () => {
    // HAL_CAN_Start times out without a transceiver: nothing holds CANRX high.
    const LEFT = 0
    for (const cell of CELLS)
      for (const [what, prepare, mode] of [
        ["nothing on CANRX", () => {}, INAK],
        ["CANRX held dominant", ({ rxPad }) => rxPad(2), INAK],
        ["CANRX idling recessive", ({ rxPad }) => rxPad(1), LEFT],
        ["loopback, nothing on CANRX", ({ w }) => w(BTR, LBKM | 0x001c0005), LEFT],
      ] as [string, (s: ReturnType<typeof soc>) => void, number][]) {
        const s = soc(cell)
        s.w(MCR, 1)
        prepare(s)
        s.w(MCR, 0)
        s.run(70e-6)
        expect.soft(s.r(MSR) & 3, `${cell.chip.name}: ${what}`).toBe(mode)
      }
    // github.com/uliano/brio docs/stm32f4/can.md, measured on a NUCLEO-F446RE.
    const s = soc(CELLS.find((cell) => cell.chip === STM32F446RE)!)
    s.w(MCR, 1)
    s.w(BTR, LBKM | 0x001c0005)
    s.rxPad(2)
    s.w(MCR, 0)
    s.run(1e-3)
    expect.soft(s.r(MSR) & 3, "loopback still waits for a recessive CANRX pad").toBe(INAK)
    s.rxPad(1)
    s.run(70e-6)
    expect.soft(s.r(MSR) & 3, "and starts once it is").toBe(LEFT)
    s.w(FMR, 0x0e00)
    s.w(FMR, 0x1400)
    expect.soft(s.r(FMR) & 0x3f00, "CAN2SB needs FINIT").toBe(0x0e00)
    s.w(FMR, 1)
    s.w(FMR, 0x1401)
    expect.soft(s.r(FMR) & 0x3f00, "CAN2SB with FINIT").toBe(0x1400)
    s.w(TI0R, 1)
    s.w(MCR, 0x8000)
    expect.soft([s.r(MCR), s.r(MSR) & 3, s.r(BTR), s.r(TSR) >>> 26, s.r(FMR) & 0x3f00], "master reset: CAN_MCR alone (RM0390 p. 1039)").toEqual([0x10002, SLAK, LBKM | 0x001c0005, 6, 0x1400])
  })

  it("reports a transmit request as unmodelled and keeps the mailbox", () => {
    for (const cell of CELLS) {
      const { mcu, w, r } = soc(cell)
      w(TI0R, (0x123 << 21) | 1)
      expect.soft(r(TSR) & (1 << 26), `${cell.chip.name}: TME0 cleared`).toBe(0)
      expect.soft([...mcu.unmodelled.features.keys()], cell.chip.name).toContain(`${cell.name} frame transmission`)
    }
  })

  it("requires the APB1 clock and the shared CAN1 clock for F446 CAN2 (RM0390 pp. 139, 146, 236, 1018–1022, 1034–1049, 1054–1056)", () => {
    for (const cell of CELLS) {
      const { w, r } = soc(cell, false)
      w(MCR, 1)
      expect.soft(r(MSR), cell.chip.name).toBe(0)
    }
    const { mcu: { bus }, run, pending, reported } = bareStm32(STM32F446RE)
    run(2e-3)
    bus.write32(RCC_APB1ENR, 1 << 26)
    expect.soft(bus.read32(0x4000681c), "CAN2 alone").toBe(0)
    bus.write32(RCC_APB1ENR, 3 << 25)
    expect.soft(bus.read32(0x4000681c), "CAN2 with CAN1").toBe(0x01230000)
    expect.soft(reported().join(), "TTCM clear").not.toContain("ES0298")
    bus.write32(0x40006400, 0x81)
    expect.soft(reported().join(), "TTCM set").toContain("ES0298 2.15.1")
    bus.write32(0x40006400, 1)
    bus.write32(0x40006800, 1)
    bus.write32(0x40023820, 1 << 26)
    bus.write32(0x40023820, 0)
    expect.soft([bus.read32(0x40006404) & 3, bus.read32(0x40006804) & 3], "CAN2RST alone").toEqual([1, 2])
    bus.write32(0x40006800, 3)
    expect.soft(bus.read32(0x40006804) & 3, "INRQ without clearing SLEEP").toBe(2)
    bus.write32(0x4000641c, 0x401c0005)
    bus.write32(0x40006400, 0)
    run(65e-6)
    expect.soft(bus.read32(0x40006404) & 1, "11 bits at 96 clocks per bit take 66 µs").toBe(1)
    run(2e-6)
    expect.soft(bus.read32(0x40006404) & 1, "synchronized").toBe(0)
    bus.write32(0x4000641c, 0)
    bus.write32(0x40006600, 0)
    bus.write32(0x40006604, 1)
    bus.write32(0x4000640c, 32)
    bus.write32(0x40006580, 1)
    bus.write32(0x40006588, 123)
    expect.soft([0x1c, 0x204, 0x0c, 0x188].map((off) => bus.read32(0x40006400 + off)), "BTR, filter, empty FIFO, pending mailbox").toEqual([0x401c0005, 0, 0, 0])
    bus.write32(0x40006414, 1 << 17)
    bus.write32(0x40006400, 2)
    expect.soft([bus.read32(0x40006404) & 18, pending(22)], "SLAKI and SCE").toEqual([18, true])
    bus.write32(0x40006404, 16)
    expect.soft(bus.read32(0x40006404) & 18, "SLAK persists after W1C").toBe(2)
    const wakeFlag = [false, true].map((recessive) => {
      const cell = soc(CELLS.find((c) => c.chip === STM32F446RE)!)
      cell.rxPad(recessive ? 2 : 1)
      cell.run(1e-6)
      cell.w(MSR, 8)
      cell.rxPad(recessive ? 1 : 2)
      cell.run(1e-6)
      return cell.r(MSR) & 8
    })
    expect.soft(wakeFlag, "a dominant edge wakes a sleeping cell, a recessive one does not").toEqual([8, 0])
    bus.write32(0x40006414, 0)
    bus.write32(0xe000e280, 1 << 22)
    bus.write32(0x40006414, 1 << 16)
    expect.soft(pending(22), "WKUIE alone asks for nothing").toBe(false)
  })

  it("is not on the F411", () => {
    expect(new Stm32(STM32F411CE).can).toHaveLength(0)
  })
})
