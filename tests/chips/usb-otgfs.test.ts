/** @module-tag needs-stm32 */
/**
 * USB OTG FS in device mode against the PC's host, under the CDC device STM32CubeMX generates with ST's USB device
 * library v2.11.6 on HAL PCD: firmware/stm32/usb-cdc on a Black Pill F411, usb-cdc-f746 on the Open746I-C's F746. At
 * 200 MHz no PLLQ divides the F746's 400 MHz VCO to 48 MHz, so its 48 MHz comes from PLLSAI's P output through
 * RCC_DCKCFGR2.CK48MSEL (RM0385 §5.3.25).
 */
import { describe, expect, it } from "vitest"
import { STM32F411CE, STM32F446RE, STM32F746IG } from "@/mcu/chip"
import { OtgFs, OTG_FS_F7 } from "@/mcu/periph/otgfs"
import { bareStm32 } from "../lib/bare-stm32"
import { usbDevice } from "../lib/usb-device"

const blackPill = (image: string, plugged = true) => usbDevice(STM32F411CE, 25e6, `${image}.elf`, plugged)
const core746 = (image: string, plugged = true) => usbDevice(STM32F746IG, 8e6, `${image}.elf`, plugged)
const PANGRAM = "the quick brown fox jumps over the lazy dog ".repeat(8)

describe("STM32F446 USB OTG FS registers", () => {
  it("gates and resets the six F446 OTG FS endpoint pairs (RM0390 pp. 58, 137, 144, 238, 1066, 1093–1119, 1126–1132, 1147–1179, TinyUSB dwc2_info.md F412/76x FS)", () => {
    const { read, write, pending, reported } = bareStm32(STM32F446RE)
    const fs = 0x50000000
    const get = (offset: number) => read(fs + offset)
    const put = (offset: number, value: number) => write(fs + offset, value)
    expect.soft(get(0x3c), "AHB2 gate closed").toBe(0)
    write(0x40023834, 1 << 7)
    const resets = () => [0x0c, 0x3c, 0x5c, 0x804, 0xe00].map(get)
    const cold = [0x1440, 0x2000, 0x03f40140, 2, 0x200b8000]
    expect.soft(resets(), "PHY, CID, FIFO configuration, disconnect and power").toEqual(cold)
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
