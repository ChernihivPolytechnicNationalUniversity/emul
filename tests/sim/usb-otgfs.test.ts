/** @module-tag needs-stm32 */
/**
 * USB OTG FS in device mode against the PC's host: firmware/stm32/usb-cdc, the CDC device
 * STM32CubeMX generates for a Black Pill F411 with ST's USB device library v2.11.6 on HAL PCD
 * (`pnpm firmware-stm32`). The host enumerates it as Linux does, binds cdc_acm, opens the port
 * with DTR and talks to it — and refuses as a PC would when the 48 MHz clock is off or VBUS
 * sensing waits on a pin the board leaves free.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { STM32F411CE } from "@/mcu/chip"
import type { ClockSource } from "@/mcu/periph/rcc"
import { Stm32 } from "@/mcu/stm32f429"
import type { UsbEvent } from "@/usb/host"

const BUILD = join(__dirname, "..", "..", "firmware", "stm32", "build")
const HSE: ClockSource = { hz: 25e6, kind: "crystal", startup: 0 }
const CODING = { baud: 115200, stopBits: 0, parity: 0, dataBits: 8 } as const

function elf(name: string): ArrayBuffer {
  const file = join(BUILD, `${name}.elf`)
  if (!existsSync(file)) throw new Error(`${file} missing: run pnpm firmware-stm32`)
  const b = readFileSync(file)
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
}

function blackPill(image: string, plugged = true) {
  const mcu = new Stm32(STM32F411CE)
  mcu.setClockSources(HSE, null)
  mcu.load(elf(image), `${image}.elf`)
  if (plugged) mcu.usbCommand({ kind: "vbus", on: true })
  const events: UsbEvent[] = []
  const run = (seconds: number) => {
    const end = mcu.time + seconds
    while (mcu.time < end - 1e-9) {
      mcu.runUntil(Math.min(end, mcu.time + 0.01))
      events.push(...mcu.drainUsbEvents())
    }
  }
  const text = (fn = 0) =>
    new TextDecoder().decode(
      Uint8Array.from(events.flatMap((e) => (e.kind === "cdc" && e.fn === fn ? [...e.data] : []))),
    )
  return { mcu, events, run, text }
}

describe("USB OTG FS device: CubeMX CDC on a Black Pill F411", () => {
  it("enumerates as Linux sees it: STM32 Virtual ComPort, 0483:5740, cdc_acm bound", () => {
    const b = blackPill("usb-cdc")
    b.run(0.6)
    const failed = b.events.find((e) => e.kind === "failed")
    expect(failed, b.mcu.usbHost.transcript.join("\n")).toBeUndefined()
    const done = b.events.find((e) => e.kind === "enumerated")
    expect(done, b.mcu.usbHost.transcript.join("\n")).toBeDefined()
    if (done?.kind !== "enumerated") return
    const d = done.device
    expect.soft(d.vid).toBe(0x0483)
    expect.soft(d.pid).toBe(0x5740)
    expect.soft(d.manufacturer).toBe("STMicroelectronics")
    expect.soft(d.product).toBe("STM32 Virtual ComPort")
    expect.soft(d.serial).toMatch(/^[0-9A-F]{12}$/)
    expect.soft(d.maxPacket0).toBe(64)
    expect.soft(d.functions.map((f) => f.kind)).toEqual(["cdc"])
    const cdc = d.functions[0]
    if (cdc.kind === "cdc") {
      expect.soft(cdc.in.bEndpointAddress).toBe(0x81)
      expect.soft(cdc.out.bEndpointAddress).toBe(0x01)
      expect.soft(cdc.notify?.bEndpointAddress).toBe(0x82)
    }
    // The attach debounce, two 50 ms resets and their recoveries come first: about 0.23 s after plugging.
    expect.soft(done.time).toBeGreaterThan(0.22)
    expect.soft(done.time).toBeLessThan(0.3)
  })

  it("the transcript has the new scheme: 64-byte read at address 0, reset, SET_ADDRESS, the rest at the address", () => {
    const b = blackPill("usb-cdc")
    b.run(0.5)
    const t = b.mcu.usbHost.transcript.join("\n")
    const order = ["GET_DESCRIPTOR DEVICE len 64 → 18 B 12 01 00 02 02 02 00 40 83 04 40 57 00 02 01 02 03 01", "SET_ADDRESS 1 → ok", "GET_DESCRIPTOR DEVICE len 18 →", "GET_DESCRIPTOR CONFIGURATION #0 len 9 →", "GET_DESCRIPTOR CONFIGURATION #0 len 67 →", "GET_DESCRIPTOR DEVICE_QUALIFIER len 10 → -32 (STALL)", "SET_CONFIGURATION 1 → ok"]
    let at = 0
    for (const line of order) {
      const i = t.indexOf(line, at)
      expect.soft(i, `${line}\n---\n${t}`).toBeGreaterThanOrEqual(0)
      if (i >= 0) at = i
    }
  })

  it("prints only while the PC holds DTR, and echoes what it is sent", () => {
    const b = blackPill("usb-cdc")
    b.run(0.5)
    expect.soft(b.text(), "port closed: nothing read").toBe("")
    b.mcu.usbCommand({ kind: "cdc-open", fn: 0, dtr: true, rts: true, coding: CODING })
    b.run(0.5)
    expect.soft(b.text()).toMatch(/^tick 0\r\ntick 1\r\n/)
    b.mcu.usbCommand({ kind: "cdc-write", fn: 0, data: new TextEncoder().encode("hello?") })
    b.run(0.05)
    expect.soft(b.text()).toContain("HELLObaud 115200 dtr 1 rts 1\r\n")
    // DTR dropped: the sketch stops ticking.
    b.mcu.usbCommand({ kind: "cdc-lines", fn: 0, dtr: false, rts: false })
    b.run(0.05)
    const before = b.text().length
    b.run(0.6)
    expect.soft(b.text().length, "no ticks without DTR").toBe(before)
    b.mcu.usbCommand({ kind: "cdc-coding", fn: 0, coding: { ...CODING, baud: 9600 } })
    b.mcu.usbCommand({ kind: "cdc-write", fn: 0, data: new TextEncoder().encode("?") })
    b.run(0.05)
    expect.soft(b.text()).toContain("baud 9600 dtr 0 rts 0\r\n")
  })

  it("a long write goes through in 64-byte packets, in order", () => {
    const b = blackPill("usb-cdc")
    b.run(0.4)
    b.mcu.usbCommand({ kind: "cdc-open", fn: 0, dtr: false, rts: false, coding: CODING })
    b.run(0.02)
    const sent = "the quick brown fox jumps over the lazy dog ".repeat(8)
    b.mcu.usbCommand({ kind: "cdc-write", fn: 0, data: new TextEncoder().encode(sent) })
    b.run(0.3)
    expect(b.text()).toBe(sent.toUpperCase())
  })

  it("unplugged: the PC sees it go, and plugged back it enumerates again", () => {
    const b = blackPill("usb-cdc")
    b.run(0.4)
    expect(b.mcu.usbHost.state).toBe("configured")
    b.mcu.usbCommand({ kind: "vbus", on: false })
    b.run(0.05)
    expect.soft(b.events.some((e) => e.kind === "detached")).toBe(true)
    expect.soft(b.mcu.usbHost.state).toBe("unpowered")
    b.mcu.usbCommand({ kind: "vbus", on: true })
    b.run(0.4)
    expect.soft(b.events.filter((e) => e.kind === "enumerated")).toHaveLength(2)
    expect.soft(b.mcu.usbHost.state).toBe("configured")
  })

  it("a power-on reset (the cable is the board's supply) starts the core's clock at 0: the PC enumerates it again", () => {
    const b = blackPill("usb-cdc")
    b.run(0.5)
    b.mcu.usbCommand({ kind: "vbus", on: false })
    b.run(0.2)
    b.mcu.reset("por")
    b.mcu.usbCommand({ kind: "vbus", on: true })
    b.run(0.6)
    expect(b.mcu.usbHost.state, b.mcu.usbHost.transcript.slice(-6).join("\n")).toBe("configured")
  })

  it("PLLQ at 50 MHz (+4.2 %): nothing gets through — device descriptor read/64, error -71", () => {
    const b = blackPill("usb-cdc-50mhz")
    b.run(1)
    const failed = b.events.find((e) => e.kind === "failed")
    expect(failed?.kind === "failed" ? failed.linux : null).toBe("device descriptor read/64, error -71")
    expect.soft(b.mcu.otg.status().problems.join(" ")).toMatch(/PLL48CLK is 50\.000 MHz \(4\.17 %\).*nothing gets through/)
  })

  it("PLLQ at 48.5 MHz (+1 %): the 18-byte descriptors pass, the 64-byte packet of the configuration fails CRC", () => {
    const b = blackPill("usb-cdc-48m5")
    b.run(1)
    const failed = b.events.find((e) => e.kind === "failed")
    expect(failed?.kind === "failed" ? failed.linux : null).toBe("unable to read config index 0 descriptor/all, error -71")
    expect.soft(b.mcu.usbHost.transcript.join("\n")).toContain("new full-speed USB device number 1, idVendor=0483, idProduct=5740")
    expect.soft(b.mcu.otg.status().problems.join(" ")).toMatch(/long packets fail CRC/)
  })

  it("VBUS sensing on a board whose PA9 is free: no pull-up, the PC sees nothing", () => {
    const b = blackPill("usb-cdc-vbus")
    b.run(0.5)
    expect.soft(b.events).toEqual([])
    expect.soft(b.mcu.otg.attached()).toBe(false)
    expect.soft(b.mcu.otg.status().problems.join(" ")).toMatch(/VBUS sensing is on but PA9 is at 0\.0 V/)
  })

  it("with PA9 at the cable's 5 V the same image connects", () => {
    const b = blackPill("usb-cdc-vbus", false)
    b.mcu.analogRead = (pad) => (pad.port === 0 && pad.pin === 9 ? 5 : null)
    b.mcu.usbCommand({ kind: "vbus", on: true })
    b.run(0.6)
    expect(b.events.some((e) => e.kind === "enumerated"), b.mcu.usbHost.transcript.join("\n")).toBe(true)
  })
})
