/**
 * The HID report descriptor parser against descriptors real devices send: TinyUSB's keyboard with a
 * report ID (TUD_HID_REPORT_DESC_KEYBOARD), the boot mouse of HID 1.11 Appendix E.10, and a
 * consumer-control array. Decoding and encoding are checked on the bytes those devices put on the bus.
 */
import { describe, expect, it } from "vitest"
import { decodeReport, encodeReport, hidKindOf, keyChar, keyName, LED, PAGE, parseHidReport, usageName } from "@/usb/hid-report"

/** TinyUSB 0.21.0's TUD_HID_REPORT_DESC_KEYBOARD(HID_REPORT_ID(1)), expanded. */
const KEYBOARD = Uint8Array.of(
  0x05, 0x01, 0x09, 0x06, 0xa1, 0x01, 0x85, 0x01,
  0x05, 0x07, 0x19, 0xe0, 0x29, 0xe7, 0x15, 0x00, 0x25, 0x01, 0x95, 0x08, 0x75, 0x01, 0x81, 0x02,
  0x95, 0x01, 0x75, 0x08, 0x81, 0x01,
  0x05, 0x08, 0x19, 0x01, 0x29, 0x05, 0x95, 0x05, 0x75, 0x01, 0x91, 0x02,
  0x95, 0x01, 0x75, 0x03, 0x91, 0x01,
  0x05, 0x07, 0x19, 0x00, 0x2a, 0xff, 0x00, 0x15, 0x00, 0x26, 0xff, 0x00, 0x95, 0x06, 0x75, 0x08, 0x81, 0x00,
  0xc0,
)

/** HID 1.11 Appendix E.10: the boot protocol mouse (3 buttons, X, Y), no report ID. */
const MOUSE = Uint8Array.of(
  0x05, 0x01, 0x09, 0x02, 0xa1, 0x01, 0x09, 0x01, 0xa1, 0x00,
  0x05, 0x09, 0x19, 0x01, 0x29, 0x03, 0x15, 0x00, 0x25, 0x01, 0x95, 0x03, 0x75, 0x01, 0x81, 0x02,
  0x95, 0x01, 0x75, 0x05, 0x81, 0x01,
  0x05, 0x01, 0x09, 0x30, 0x09, 0x31, 0x15, 0x81, 0x25, 0x7f, 0x75, 0x08, 0x95, 0x02, 0x81, 0x06,
  0xc0, 0xc0,
)

/** A consumer-control collection as TinyUSB's TUD_HID_REPORT_DESC_CONSUMER: one 16-bit array slot. */
const CONSUMER = Uint8Array.of(0x05, 0x0c, 0x09, 0x01, 0xa1, 0x01, 0x85, 0x03, 0x15, 0x01, 0x26, 0x9c, 0x02, 0x19, 0x01, 0x2a, 0x9c, 0x02, 0x75, 0x10, 0x95, 0x01, 0x80 | 0x01, 0x00, 0xc0)

describe("HID report descriptors", () => {
  it("give TinyUSB's keyboard ID 1, an 8-byte input report and a 1-byte LED output report", () => {
    const k = parseHidReport(KEYBOARD)
    expect(k.warnings).toEqual([])
    expect(k.usesIds).toBe(true)
    expect(hidKindOf(k)).toBe("keyboard")
    const input = k.reports.find((r) => r.kind === "input")!
    const output = k.reports.find((r) => r.kind === "output")!
    expect.soft(input.id).toBe(1)
    expect.soft(input.bits).toBe(64)
    expect.soft(output.bits).toBe(8)
  })

  it("decode Left Shift + H as 'H', the reserved byte and empty slots as nothing", () => {
    const k = parseHidReport(KEYBOARD)
    const d = decodeReport(k, "input", Uint8Array.of(1, 0x02, 0, 0x0b, 0, 0, 0, 0, 0))!
    const down = d.values.filter((v) => v.value)
    expect(down.map((v) => usageName(v.page, v.usage))).toEqual(["Left Shift", "H"])
    expect(keyChar(0x0b, true)).toBe("H")
    expect(keyChar(0x0b, false)).toBe("h")
    expect(keyChar(0x0b, false, true)).toBe("H")
    expect(keyChar(0x1e, true, true)).toBe("!")
    expect(keyName(0x28)).toBe("Enter")
  })

  it("take ErrorRollOver, usage 1 in every slot, for no key", () => {
    const k = parseHidReport(KEYBOARD)
    const d = decodeReport(k, "input", Uint8Array.of(1, 0, 0, 1, 1, 1, 1, 1, 1))!
    expect(d.values.filter((v) => v.array)).toEqual([])
  })

  it("encode Caps Lock as usbhid sends it: [1, 0x02]", () => {
    const k = parseHidReport(KEYBOARD)
    expect([...encodeReport(k, "output", 1, [{ page: PAGE.LED, usage: LED.CAPS_LOCK, value: 1 }])!]).toEqual([1, 0x02])
    expect([...encodeReport(k, "output", 1, [{ page: PAGE.LED, usage: LED.NUM_LOCK, value: 1 }, { page: PAGE.LED, usage: LED.SCROLL_LOCK, value: 1 }])!]).toEqual([1, 0x05])
  })

  it("give the boot mouse no ID, buttons and signed relative X/Y", () => {
    const m = parseHidReport(MOUSE)
    expect(m.usesIds).toBe(false)
    expect(hidKindOf(m)).toBe("mouse")
    const d = decodeReport(m, "input", Uint8Array.of(0b101, 0xfb, 0x07))!
    const by = Object.fromEntries(d.values.map((v) => [usageName(v.page, v.usage), v.value]))
    expect(by).toEqual({ "Button 1": 1, "Button 2": 0, "Button 3": 1, X: -5, Y: 7 })
    expect(d.values.find((v) => v.usage === 0x30)?.relative).toBe(true)
  })

  it("read Volume Up from a consumer control's 16-bit array slot", () => {
    const c = parseHidReport(CONSUMER)
    expect(hidKindOf(c)).toBe("consumer control")
    const d = decodeReport(c, "input", Uint8Array.of(3, 0xe9, 0x00))!
    expect(d.values.map((v) => usageName(v.page, v.usage))).toEqual(["Volume Up"])
  })

  it("warn about a broken descriptor instead of throwing", () => {
    const bad = parseHidReport(Uint8Array.of(0x05, 0x01, 0xa1, 0x01, 0x26, 0xff))
    expect(bad.warnings.length).toBeGreaterThan(0)
  })
})
