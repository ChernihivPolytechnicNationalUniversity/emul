/** @module-tag needs-stm32 */
/**
 * USB OTG FS in device mode against the PC's host, under the CDC device STM32CubeMX generates with ST's USB device
 * library v2.11.6 on HAL PCD: firmware/stm32/usb-cdc on a Black Pill F411, usb-cdc-f746 on the Open746I-C's F746. At
 * 200 MHz no PLLQ divides the F746's 400 MHz VCO to 48 MHz, so its 48 MHz comes from PLLSAI's P output through
 * RCC_DCKCFGR2.CK48MSEL (RM0385 §5.3.25).
 */
import { describe, expect, it } from "vitest"
import { STM32F411CE, STM32F446RE, STM32F746IG } from "@/mcu/chip"
import { OtgFs, OTG_FS_F446, OTG_FS_F7 } from "@/mcu/periph/otgfs"
import { bareStm32 } from "../lib/bare-stm32"
import { usbDevice } from "../lib/usb-device"

const blackPill = (image: string, plugged = true) => usbDevice(STM32F411CE, 25e6, `${image}.elf`, plugged)
const core746 = (image: string, plugged = true) => usbDevice(STM32F746IG, 8e6, `${image}.elf`, plugged)
const PANGRAM = "the quick brown fox jumps over the lazy dog ".repeat(8)

describe("STM32F446 USB OTG FS registers", () => {
  it("gates and resets the six F446 OTG FS endpoint pairs (RM0390 pp. 58, 137, 144, 238, 1066, 1093–1119, 1126–1132, 1147–1179, TinyUSB DWC2 F412/76x FS dump)", () => {
    const { read, write, pending, clearPending, reported } = bareStm32(STM32F446RE)
    const fs = 0x50000000
    const get = (offset: number) => read(fs + offset)
    const put = (offset: number, value: number) => write(fs + offset, value)
    expect.soft(get(0x3c), "AHB2 gate closed").toBe(0)
    write(0x40023834, 1 << 7)
    const resets = () => [0x0c, 0x3c, 0x5c, 0x804, 0xe00, 0xb00, 0xb20].map(get)
    const cold = [0x1440, 0x2000, 0x03f40140, 2, 0x200b8000, 0x8000, 0]
    expect.soft(resets(), "PHY, CID, FIFO configuration, disconnect, power, OUT endpoints 0 and 1").toEqual(cold)
    expect.soft([0x28, 0x104, 0x108, 0x10c, 0x110, 0x114, 0x118].map(get), "TX FIFO allocation").toEqual([
      0x02000200, 0x02000400, 0x02000600, 0x02000800, 0x02000a00, 0x02000c00, 0,
    ])
    expect.soft([0x40, 0x44, 0x48, 0x4c, 0x50].map(get), "TinyUSB core identification").toEqual([
      0x4f54320a, 0, 0x229ed520, 0x0200d1e8, 0x17f08030,
    ])
    expect.soft(reported(), "core identification").toEqual([])
    for (const [offset, input, kept] of [
      [0x0c, 0, 0x40], [0x18, 0x08c20000, 0x08800000], [0x38, 0x3f0000, 0x210000], [0x54, 0x10008003, 0x10000003],
      [0x810, 0xffff, 0x207b], [0x814, 0xffff, 0x313b], [0xe00, 0xff, 0x200b8023],
      [0x9b0, 0x80040, 0x80040], [0xbb0, 0x80040, 0x80040], [0x9d0, 0x80040, 0], [0xbd0, 0x80040, 0],
    ]) {
      put(offset, input)
      expect.soft(get(offset), `OTG FS +0x${offset.toString(16)}`).toBe(kept)
    }
    put(0x81c, 1 << 5)
    put(0x834, 1 << 5)
    put(0x18, 1 << 18)
    expect.soft(pending(67), "global mask closed").toBe(false)
    put(8, 1)
    expect.soft(pending(67), "EP5 TX FIFO empty").toBe(true)
    put(0x3c, 1)
    write(0x40023814, 1 << 7)
    write(0x40023814, 0)
    expect.soft(resets(), "OTGFSRST").toEqual(cold)
    clearPending(67)
    put(0x18, 0x04000020)
    put(8, 1)
    expect.soft(pending(67), "device mode ignores empty host FIFOs").toBe(false)
    put(0x800, 0x73)
    put(0x804, 0x800)
    put(0x38, 0x210000)
    put(0xe00, 0x23)
    put(0x10, 1)
    expect.soft([8, 0x18, 0x800, 0x804, 0x38, 0xe00].map(get), "CSRST retention").toEqual([0, 0, 0x02200003, 0, 0x210000, 0x200b8003])
  })

  it("completes F446 transfers as firmware drains RX (RM0390 pp. 1069, 1103, 1110, 1120, 1151, 1166–1179, 1231–1238, 1245–1246)", () => {
    const usb = new OtgFs(OTG_FS_F446)
    const get = (offset: number) => usb.read(offset, 4)
    const put = (offset: number, value: number) => usb.write(offset, value, 4)
    let vbus = 5
    usb.vbusPin = () => vbus
    usb.dpPin = () => 3.3
    usb.peer = { wake() {}, sofEpoch: null, powered: true }
    put(0x38, 0x210000)
    put(0x804, 0)
    usb.busReset(false)
    put(0x10, 2)
    expect.soft([get(0x10), get(0x808)], "partial reset retains enumeration and live D+").toEqual([0x80000000, 0x800006])
    put(0x24, 16)
    put(0xb30, 0x80008)
    put(0xb20, 0x84088007)
    put(0xb30, 0)
    expect.soft([get(0xb20) & 2047, get(0xb30)], "7 byte MPS and protected OUT size").toEqual([7, 0x80008])
    expect.soft(usb.outToken(0, 1, new Uint8Array(6), 0), "13 words reserved for SETUP").toBe("nak")
    put(0x24, 32)
    expect.soft(usb.outToken(0, 1, new Uint8Array(6), 0), "short OUT").toBe("ack")
    expect.soft([get(0xb30), get(0xb20) >>> 31, get(0xb20) & 0x20000], "count, enable, NAK").toEqual([8, 1, 0x20000])
    expect.soft(get(0x20), "data status").toBe(0x40061)
    usb.fifoRead()
    usb.fifoRead()
    expect.soft([get(0xb30), get(0xb28)], "drained before XFRC").toEqual([2, 0])
    expect.soft([get(0x20), get(0xb28), get(0xb20) >>> 31], "completion pop").toEqual([0x60001, 1, 0])
    put(0x804, 0x200)
    expect.soft([get(0x14) & 128, get(0x20), get(0x14) & 128], "global NAK pop").toEqual([0, 0x20000, 128])
    put(0xb10, 0x60080018)
    put(0xb00, 0x80200000)
    expect.soft(usb.setup(0, Uint8Array.of(0, 1, 0, 0, 0, 0, 1, 0)), "SETUP bypasses NAK").toBe("ack")
    get(0x20)
    usb.fifoRead()
    usb.fifoRead()
    usb.outToken(0, 0, Uint8Array.of(1), 1)
    expect.soft([get(0x20), get(0xb00) >>> 31, get(0xb08)], "SETUP done").toEqual([0x80000, 0, 8])
    put(0x804, 0x400)
    put(0xb10, 0x80040)
    put(0xb00, 0x84000000)
    usb.outToken(0, 0, Uint8Array.of(1), 1)
    get(0x20)
    usb.fifoRead()
    expect.soft(get(0x20), "control write status phase, DATA0 completion").toBe(0x08060000)
    put(0x930, 0x480024)
    put(0x920, 0x84488004)
    for (let i = 0; i < 9; i++) usb.fifoWrite(1, i)
    expect.soft(get(0x930), "only eight four-byte packets posted").toBe(0x480004)
    const reported: string[] = []
    usb.onUnsupported = (what) => reported.push(what)
    put(0x10, 0x420)
    put(0x930, 0x100050)
    put(0x920, 0x84488040)
    for (let i = 0; i < 16; i++) usb.fifoWrite(1, i)
    get(0x938)
    for (let i = 0; i < 4; i++) usb.fifoWrite(1, i)
    get(0x938)
    expect.soft(reported, "64 and 16 bytes written whole").toEqual([])
    put(0x10, 0x420)
    usb.fifoWrite(1, 0)
    get(0x938)
    expect.soft(reported.join(), "endpoint register read inside a packet").toContain("ES0298 2.16.1")
    const depthProblems = [16, 15].map((words) => {
      put(0x104, (words << 16) | 0x200)
      return usb.status().problems.filter((what) => what.includes("at least 16 words")).length
    })
    expect.soft(depthProblems, "a TX FIFO of 16 words is the smallest allowed (RM0390 p. 1132)").toEqual([0, 1])
    put(0x104, (16 << 16) | 0x200)
    put(0x10, 0x420)
    put(0x930, 0x180080)
    put(0x920, 0x84488040)
    reported.length = 0
    for (let i = 0; i < 16; i++) usb.fifoWrite(1, i)
    expect.soft(reported, "16 words fit").toEqual([])
    usb.fifoWrite(1, 16)
    expect.soft(reported.join(), "the 17th does not").toContain("past its 16 words")
    usb.busReset(true)
    expect.soft([get(0x920) & 0x8000, get(0xb20) & 0x8000], "USB reset deactivates both directions").toEqual([0, 0])
    vbus = 0.8
    usb.lineChanged()
    expect.soft(get(4) & 4, "session end threshold excluded").toBe(0)
    vbus = 0.79
    usb.lineChanged()
    expect.soft(get(4) & 4, "session end below 0.8 V").toBe(4)
    put(4, 4)
    expect.soft(get(4) & 4, "SEDET W1C").toBe(0)
  })
})

describe("USB OTG FS device under ST's CDC library", () => {
  it("enumerates as Linux sees it: STM32 Virtual ComPort, 0483:5740, cdc_acm bound", () => {
    for (const [name, b] of [["F411", blackPill("usb-cdc")], ["F746", core746("usb-cdc-f746")]] as const) {
      b.run(0.6)
      const { device, time } = b.enumerated()
      expect.soft(device, name).toMatchObject({
        vid: 0x0483, pid: 0x5740, manufacturer: "STMicroelectronics", product: "STM32 Virtual ComPort", maxPacket0: 64,
        functions: [{ kind: "cdc", in: { bEndpointAddress: 0x81 }, out: { bEndpointAddress: 0x01 }, notify: { bEndpointAddress: 0x82 } }],
      })
      expect.soft(device.functions, name).toHaveLength(1)
      expect.soft(device.serial, name).toMatch(/^[0-9A-F]{12}$/)
      // The attach debounce, two 50 ms resets and their recoveries come first: about 0.23 s after plugging.
      expect.soft(time, name).toBeGreaterThan(0.22)
      expect.soft(time, name).toBeLessThan(0.3)
      expect.soft(b.events.filter((e) => e.kind === "failed"), name).toEqual([])
    }
  })

  it("is asked in Linux's order: 64 bytes at address 0, a reset, SET_ADDRESS, the rest at the address", () => {
    const b = blackPill("usb-cdc")
    b.run(0.5)
    const order = ["GET_DESCRIPTOR DEVICE len 64 → 18 B 12 01 00 02 02 02 00 40 83 04 40 57 00 02 01 02 03 01", "SET_ADDRESS 1 → ok", "GET_DESCRIPTOR DEVICE len 18 →", "GET_DESCRIPTOR CONFIGURATION #0 len 9 →", "GET_DESCRIPTOR CONFIGURATION #0 len 67 →", "GET_DESCRIPTOR DEVICE_QUALIFIER len 10 → -32 (STALL)", "SET_CONFIGURATION 1 → ok"]
    const found = b.mcu.usbHost.transcript.flatMap((line) => order.filter((request) => line.includes(request)))
    expect(found, b.transcript()).toEqual(order)
  })

  it("prints only while the PC holds DTR, and echoes what it is sent", () => {
    const b = blackPill("usb-cdc")
    b.run(0.5)
    expect.soft(b.text(), "port closed: nothing read").toBe("")
    b.open(true, true)
    b.run(0.5)
    expect.soft(b.text()).toMatch(/^tick 0\r\ntick 1\r\n/)
    b.send("hello?")
    b.run(0.05)
    expect.soft(b.text()).toContain("HELLObaud 115200 dtr 1 rts 1\r\n")
    b.lines(false, false)
    b.run(0.05)
    const before = b.text().length
    b.run(0.6)
    expect.soft(b.text().length, "no ticks without DTR").toBe(before)
    b.mcu.usbCommand({ kind: "cdc-coding", fn: 0, coding: { baud: 9600, stopBits: 0, parity: 0, dataBits: 8 } })
    b.send("?")
    b.run(0.05)
    expect.soft(b.text()).toContain("baud 9600 dtr 0 rts 0\r\n")
  })

  it("carries a long write through in 64-byte packets, in order", () => {
    for (const [name, b] of [["F411", blackPill("usb-cdc")], ["F746", core746("usb-cdc-f746")]] as const) {
      b.run(0.5)
      b.open(false, false)
      b.run(0.02)
      b.send(`${PANGRAM}?`)
      b.run(0.3)
      expect.soft(b.text(), name).toBe(`${PANGRAM.toUpperCase()}baud 115200 dtr 0 rts 0\r\n`)
    }
  })

  it("suspends in two stages on unplug and enumerates again on reconnect (RM0410 p. 1572)", () => {
    const usb = new OtgFs(OTG_FS_F7)
    let ms = 0
    usb.now = () => ms / 1000
    usb.peer = { wake() {}, sofEpoch: null, powered: true }
    usb.writeWord(0, 0xc0)
    usb.writeWord(0x38, 1 << 16)
    usb.writeWord(0x804, 0)
    usb.lineChanged()
    usb.peer.powered = false
    usb.lineChanged()
    for (const [at, flags, suspended] of [[2, 0, 0], [3, 0x400, 0], [5, 0, 0], [6, 0x800, 1]]) {
      ms = at
      usb.tick(0)
      expect.soft([usb.readWord(0x14) & 0xc00, usb.readWord(0x808) & 1], `${at} ms idle`).toEqual([flags, suspended])
      usb.writeWord(0x14, flags)
    }

    const b = blackPill("usb-cdc")
    b.run(0.4)
    expect(b.mcu.usbHost.state).toBe("configured")
    b.plug(false)
    b.run(0.05)
    expect.soft(b.events.some((e) => e.kind === "detached")).toBe(true)
    expect.soft(b.mcu.usbHost.state).toBe("unpowered")
    b.plug(true)
    b.run(0.4)
    expect.soft(b.mcu.usbHost.state).toBe("configured")
    // Where the cable is the board's supply, the core's clock starts at 0 again.
    b.plug(false)
    b.run(0.2)
    b.mcu.reset("por")
    b.plug(true)
    b.run(0.6)
    expect.soft(b.mcu.usbHost.state, b.transcript()).toBe("configured")
    expect.soft(b.events.filter((e) => e.kind === "enumerated")).toHaveLength(3)
  })

  it("stays off the bus with VBUS sensing on until PA9 has the cable's 5 V, and says so", () => {
    for (const [name, make] of [["F411", (plugged: boolean) => blackPill("usb-cdc-vbus", plugged)], ["F746", (plugged: boolean) => core746("usb-cdc-f746-vbus", plugged)]] as const) {
      const free = make(true)
      free.run(0.5)
      expect.soft(free.events, `${name}, PA9 free`).toEqual([])
      expect.soft(free.mcu.otg.attached(), `${name}, PA9 free`).toBe(false)
      expect.soft(free.mcu.otg.status().problems.join(" "), name).toMatch(/VBUS sensing is on but PA9 is at 0\.0 V/)
      const wired = make(false)
      wired.mcu.analogRead = (pad) => (pad.port === 0 && pad.pin === 9 ? 5 : null)
      wired.plug(true)
      wired.run(0.6)
      expect.soft(wired.events.some((e) => e.kind === "enumerated"), `${name}, PA9 at 5 V: ${wired.transcript()}`).toBe(true)
    }
  })
})

describe("USB OTG FS 48 MHz clock", () => {
  it("runs the F746 at 200 MHz with PLL48CLK from PLLSAI P, and its HAL touches nothing unmodelled", () => {
    const b = core746("usb-cdc-f746")
    b.run(0.4)
    const { rcc, clocks, otg, unmodelled } = b.mcu
    expect.soft([clocks.sysclk, rcc.pll48Source(), rcc.pll48Hz()]).toEqual([200e6, "PLLSAI P", 48e6])
    expect.soft(rcc.pllOutput().q, "PLLQ is off 48 MHz: the reason for the mux").toBe(50e6)
    expect.soft([otg.status().problems, unmodelled.summary()]).toEqual([[], []])
  })

  it("lets nothing through when it is off, and names its source and the way out", () => {
    for (const [name, b, problem] of [
      ["F411, PLLQ 50 MHz", blackPill("usb-cdc-50mhz"), /PLL48CLK is 50\.000 MHz \(4\.17 %\).*nothing gets through/],
      ["F746, PLLQ 50 MHz", core746("usb-cdc-f746-pllq"), /PLL48CLK from PLLQ is 50\.000 MHz \(4\.17 %\).*nothing gets through; PLLSAI P can give 48 MHz instead \(RCC_DCKCFGR2\.CK48MSEL = 1\)/],
      ["F746, PLLSAI P 42 MHz", core746("usb-cdc-f746-42mhz"), /PLL48CLK from PLLSAI P is 42\.000 MHz \(-12\.50 %\).*nothing gets through$/],
    ] as const) {
      b.run(1)
      expect.soft(b.failed(), name).toMatchObject({ linux: "device descriptor read/64, error -71", windows: expect.stringMatching(/Device Descriptor Request Failed/) })
      expect.soft(b.mcu.otg.status().problems.join(" "), name).toMatch(problem)
    }
  })

  it("passes the 18-byte descriptors 1 % off, and fails the CRC of the configuration's 64-byte packet", () => {
    const b = blackPill("usb-cdc-48m5")
    b.run(1)
    expect(b.failed().linux).toBe("unable to read config index 0 descriptor/all, error -71")
    expect.soft(b.transcript()).toContain("new full-speed USB device number 1, idVendor=0483, idProduct=5740")
    expect.soft(b.mcu.otg.status().problems.join(" ")).toMatch(/long packets fail CRC/)
  })
})
