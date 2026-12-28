/** @module-tag slow */
/** @module-tag needs-stm32 */
/**
 * USB OTG FS under TinyUSB 0.21.0's DWC2 driver instead of ST's PCD: firmware/stm32/tinyusb-cdc-hid,
 * a composite CDC port + HID keyboard on a Black Pill F411 (`pnpm firmware-stm32`). TinyUSB sizes
 * the core from GSNPSID/GHWCFG, forces B-valid through GOTGCTL, programs EP0 through STUPCNT and
 * fills TX FIFOs from the TXFE interrupt — a different path through the same registers.
 */
import { describe, expect, it } from "vitest"
import { STM32F411CE } from "@/mcu/chip"
import { usbDevice } from "../lib/usb-device"

const KEY = { port: 0, pin: 0 }

function blackPill() {
  const device = usbDevice(STM32F411CE, 25e6, "tinyusb-cdc-hid.elf")
  device.mcu.setPad(KEY, true)
  device.run(0.5)
  /** Keys pressed, in order, from the keyboard's reports (report ID 1, modifiers, reserved, six keys). */
  const typed = () =>
    device.events
      .flatMap((e) => (e.kind === "hid" && e.fn === 1 && e.report[0] === 1 && e.report[3] ? [e.report[3]] : []))
      .map((usage) => String.fromCharCode(0x61 + usage - 4))
      .join("")
  return { ...device, typed }
}

describe("USB OTG FS device under TinyUSB", () => {
  it("enumerates: cafe:4005, an IAD CDC port and a keyboard, the serial from the UID", () => {
    const b = blackPill()
    const { device } = b.enumerated()
    expect.soft(device).toMatchObject({
      vid: 0xcafe, pid: 0x4005, manufacturer: "TinyUSB", product: "Black Pill CDC + keyboard", warnings: [],
      functions: [{ kind: "cdc" }, { kind: "hid", usage: "keyboard", in: { bEndpointAddress: 0x83 } }],
    })
    expect.soft(device.functions).toHaveLength(2)
    expect.soft(device.serial).toMatch(/^[0-9A-F]{24}$/)
    expect.soft(b.events.filter((e) => e.kind === "failed")).toEqual([])
    expect.soft(b.mcu.unmodelled.summary(), "registers TinyUSB touched that are not modelled").toEqual([])
  })

  it("ticks with DTR, echoes upper-cased and answers the line coding on its CDC port", () => {
    const b = blackPill()
    b.open(true, false)
    b.run(0.5)
    expect.soft(b.text()).toMatch(/^tick 0\r\ntick 1\r\n/)
    b.send("abc?")
    b.run(0.05)
    expect.soft(b.text()).toContain("ABCbaud 115200 dtr 1 rts 0\r\n")
  })

  it("sends a long write back whole, in order", () => {
    const b = blackPill()
    b.open(false, false)
    b.run(0.02)
    const sent = "pack my box with five dozen liquor jugs ".repeat(10)
    b.send(sent)
    b.run(0.4)
    expect(b.text()).toBe(sent.toUpperCase())
  })

  it("types h, i as press and release reports on '!' over CDC and on the KEY button", () => {
    const b = blackPill()
    b.open(false, false)
    b.send("!")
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

  it("hears the PC's Caps Lock through the keyboard's output report", () => {
    const b = blackPill()
    b.open(true, false)
    b.run(0.05)
    for (const [leds, said] of [[0x02, "caps 1\r\n"], [0x00, "caps 0\r\n"]] as const) {
      b.mcu.usbCommand({ kind: "hid-output", fn: 1, report: Uint8Array.of(1, leds) })
      b.run(0.05)
      expect.soft(b.text(), `${leds} ${said}`).toContain(said)
    }
  })

  it("enumerates again and works when unplugged and plugged back", () => {
    const b = blackPill()
    b.plug(false)
    b.run(0.1)
    b.plug(true)
    b.run(0.6)
    expect.soft(b.events.filter((e) => e.kind === "enumerated"), b.transcript()).toHaveLength(2)
    b.open(true, false)
    b.run(0.3)
    expect.soft(b.text()).toContain("tick 0\r\n")
  })
})
