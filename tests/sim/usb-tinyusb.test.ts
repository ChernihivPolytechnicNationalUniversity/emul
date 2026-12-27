/** @module-tag slow */
/** @module-tag needs-stm32 */
/**
 * USB OTG FS under TinyUSB 0.21.0's DWC2 driver instead of ST's PCD: firmware/stm32/tinyusb-cdc-hid,
 * a composite CDC port + HID keyboard on a Black Pill F411 (`pnpm firmware-stm32`). TinyUSB sizes
 * the core from GSNPSID/GHWCFG, forces B-valid through GOTGCTL, programs EP0 through STUPCNT and
 * fills TX FIFOs from the TXFE interrupt — a different path through the same registers.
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
const KEY = { port: 0, pin: 0 }

function elf(name: string): ArrayBuffer {
  const file = join(BUILD, `${name}.elf`)
  if (!existsSync(file)) throw new Error(`${file} missing: run pnpm firmware-stm32`)
  const b = readFileSync(file)
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
}

function blackPill() {
  const mcu = new Stm32(STM32F411CE)
  mcu.setClockSources(HSE, null)
  mcu.load(elf("tinyusb-cdc-hid"), "tinyusb-cdc-hid.elf")
  mcu.setPad(KEY, true)
  mcu.usbCommand({ kind: "vbus", on: true })
  const events: UsbEvent[] = []
  const run = (seconds: number) => {
    const end = mcu.time + seconds
    while (mcu.time < end - 1e-9) {
      mcu.runUntil(Math.min(end, mcu.time + 0.01))
      events.push(...mcu.drainUsbEvents())
    }
  }
  const text = () => new TextDecoder().decode(Uint8Array.from(events.flatMap((e) => (e.kind === "cdc" && e.fn === 0 ? [...e.data] : []))))
  /** Keys pressed, in order, from the keyboard's reports (report ID 1, modifiers, reserved, six keys). */
  const typed = () =>
    events
      .flatMap((e) => (e.kind === "hid" && e.fn === 1 && e.report[0] === 1 && e.report[3] ? [e.report[3]] : []))
      .map((usage) => String.fromCharCode(0x61 + usage - 4))
      .join("")
  const transcript = () => mcu.usbHost.transcript.join("\n")
  return { mcu, events, run, text, typed, transcript }
}

describe("USB OTG FS device: TinyUSB CDC + HID keyboard on a Black Pill F411", () => {
  it("enumerates: cafe:4005, an IAD CDC port and a keyboard, the serial from the UID", () => {
    const b = blackPill()
    b.run(0.6)
    expect(b.events.find((e) => e.kind === "failed"), b.transcript()).toBeUndefined()
    const done = b.events.find((e) => e.kind === "enumerated")
    expect(done, b.transcript()).toBeDefined()
    if (done?.kind !== "enumerated") return
    const d = done.device
    expect.soft(d.vid).toBe(0xcafe)
    expect.soft(d.pid).toBe(0x4005)
    expect.soft(d.manufacturer).toBe("TinyUSB")
    expect.soft(d.product).toBe("Black Pill CDC + keyboard")
    expect.soft(d.serial).toMatch(/^[0-9A-F]{24}$/)
    expect.soft(d.functions.map((f) => f.kind)).toEqual(["cdc", "hid"])
    const hid = d.functions[1]
    if (hid.kind === "hid") {
      expect.soft(hid.usage).toBe("keyboard")
      expect.soft(hid.in.bEndpointAddress).toBe(0x83)
    }
    expect.soft(d.warnings).toEqual([])
    expect.soft(b.mcu.unmodelled.summary(), "registers TinyUSB touched that are not modelled").toEqual([])
  })

  it("the CDC port: ticks with DTR, echoes upper-cased, answers the line coding", () => {
    const b = blackPill()
    b.run(0.5)
    b.mcu.usbCommand({ kind: "cdc-open", fn: 0, dtr: true, rts: false, coding: CODING })
    b.run(0.5)
    expect.soft(b.text()).toMatch(/^tick 0\r\ntick 1\r\n/)
    b.mcu.usbCommand({ kind: "cdc-write", fn: 0, data: new TextEncoder().encode("abc?") })
    b.run(0.05)
    expect.soft(b.text()).toContain("ABCbaud 115200 dtr 1 rts 0\r\n")
  })

  it("a long write comes back whole, in order", () => {
    const b = blackPill()
    b.run(0.5)
    b.mcu.usbCommand({ kind: "cdc-open", fn: 0, dtr: false, rts: false, coding: CODING })
    b.run(0.02)
    const sent = "pack my box with five dozen liquor jugs ".repeat(10)
    b.mcu.usbCommand({ kind: "cdc-write", fn: 0, data: new TextEncoder().encode(sent) })
    b.run(0.4)
    expect(b.text()).toBe(sent.toUpperCase())
  })

  it("the keyboard types: '!' over CDC and the KEY button both send h, i as press/release reports", () => {
    const b = blackPill()
    b.run(0.5)
    b.mcu.usbCommand({ kind: "cdc-open", fn: 0, dtr: false, rts: false, coding: CODING })
    b.mcu.usbCommand({ kind: "cdc-write", fn: 0, data: new TextEncoder().encode("!") })
    b.run(0.2)
    expect.soft(b.typed(), b.transcript()).toBe("hi")
    const releases = b.events.filter((e) => e.kind === "hid" && e.report.slice(1).every((x) => x === 0))
    expect.soft(releases.length).toBeGreaterThanOrEqual(2)
    b.mcu.setPad(KEY, false)
    b.run(0.1)
    b.mcu.setPad(KEY, true)
    b.run(0.2)
    expect.soft(b.typed()).toBe("hihi")
  })

  it("the PC's Caps Lock reaches the board: PC13 lit, 'caps 1' on the port", () => {
    const b = blackPill()
    b.run(0.5)
    b.mcu.usbCommand({ kind: "cdc-open", fn: 0, dtr: true, rts: false, coding: CODING })
    b.run(0.05)
    b.mcu.usbCommand({ kind: "hid-output", fn: 1, report: Uint8Array.of(1, 0x02) })
    b.run(0.05)
    expect.soft(b.text()).toContain("caps 1\r\n")
    b.mcu.usbCommand({ kind: "hid-output", fn: 1, report: Uint8Array.of(1, 0x00) })
    b.run(0.05)
    expect.soft(b.text()).toContain("caps 0\r\n")
  })

  it("unplugged and back: enumerated twice, the port works again", () => {
    const b = blackPill()
    b.run(0.5)
    b.mcu.usbCommand({ kind: "vbus", on: false })
    b.run(0.1)
    b.mcu.usbCommand({ kind: "vbus", on: true })
    b.run(0.6)
    expect.soft(b.events.filter((e) => e.kind === "enumerated"), b.transcript()).toHaveLength(2)
    b.mcu.usbCommand({ kind: "cdc-open", fn: 0, dtr: true, rts: false, coding: CODING })
    b.run(0.3)
    expect.soft(b.text()).toContain("tick 0\r\n")
  })
})
