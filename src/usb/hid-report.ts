/**
 * HID report descriptors (Device Class Definition for HID 1.11 §6.2.2) and the reports they
 * describe: what the OS's HID parser makes of a device — its reports by ID and direction, each
 * field's bits, usages and logical range — and the values a report carries, decoded and encoded
 * the way hid-core does it.
 *
 * Items are short items (a prefix byte: tag, type, size 0/1/2/4); long items (0xFE) are skipped as
 * the spec reserves them. Global items stack with Push/Pop; local items end with each main item.
 * A 4-byte Usage is an extended usage (page in its high half). Logical Minimum and Maximum are
 * signed at their item size; when Maximum reads below Minimum it was meant unsigned (a common
 * descriptor mistake hid-core forgives the same way).
 */

export type HidReportKind = "input" | "output" | "feature"

export type HidField = {
  /** Bit offset in the report, after the report ID byte (if the device uses IDs). */
  offset: number
  size: number
  count: number
  page: number
  /** Explicit usages (Usage items), one per element; the last repeats when there are fewer. */
  usages: number[]
  /** A Usage Minimum/Maximum range, when given instead. */
  usageMin: number | null
  usageMax: number | null
  logicalMin: number
  logicalMax: number
  /** Main item flags: Constant (padding), Variable (one value per usage) vs Array (indices), Relative. */
  constant: boolean
  variable: boolean
  relative: boolean
}

export type HidReport = { kind: HidReportKind; id: number; bits: number; fields: HidField[] }

export type HidLayout = {
  /** Any Report ID item: every report starts with its ID byte. */
  usesIds: boolean
  reports: HidReport[]
  /** The top-level application collections: what the device is (a keyboard, a mouse…). */
  applications: { page: number; usage: number }[]
  /** What the parser could not take, in words; the device still binds, as with hid-core's warnings. */
  warnings: string[]
}

type Globals = { page: number; logicalMin: number; logicalMax: number; size: number; count: number; id: number; rawMax: number; maxSize: number }

const MAIN = { INPUT: 0x80, OUTPUT: 0x90, FEATURE: 0xb0, COLLECTION: 0xa0, END_COLLECTION: 0xc0 } as const
const GLOBAL = { USAGE_PAGE: 0x04, LOGICAL_MIN: 0x14, LOGICAL_MAX: 0x24, REPORT_SIZE: 0x74, REPORT_ID: 0x84, REPORT_COUNT: 0x94, PUSH: 0xa4, POP: 0xb4 } as const
const LOCAL = { USAGE: 0x08, USAGE_MIN: 0x18, USAGE_MAX: 0x28 } as const
const APPLICATION = 0x01

const signed = (v: number, bytes: number) => (bytes === 0 ? 0 : bytes === 4 ? v | 0 : v & (1 << (8 * bytes - 1)) ? v - (1 << (8 * bytes)) : v)

export function parseHidReport(desc: Uint8Array): HidLayout {
  const reports = new Map<string, HidReport>()
  const applications: { page: number; usage: number }[] = []
  const warnings: string[] = []
  let g: Globals = { page: 0, logicalMin: 0, logicalMax: 0, size: 0, count: 0, id: 0, rawMax: 0, maxSize: 0 }
  const stack: Globals[] = []
  let usages: { page: number | null; usage: number }[] = []
  let usageMin: number | null = null
  let usageMax: number | null = null
  let depth = 0
  let usesIds = false

  const reportOf = (kind: HidReportKind, id: number) => {
    const key = `${kind}:${id}`
    let r = reports.get(key)
    if (!r) reports.set(key, (r = { kind, id, bits: 0, fields: [] }))
    return r
  }

  for (let i = 0; i < desc.length; ) {
    const prefix = desc[i]
    if (prefix === 0xfe) {
      i += 3 + (desc[i + 1] ?? 0)
      continue
    }
    const bytes = [0, 1, 2, 4][prefix & 3]
    if (i + bytes >= desc.length) {
      warnings.push(`report descriptor ends inside an item at byte ${i}`)
      break
    }
    let value = 0
    for (let k = 0; k < bytes; k++) value |= desc[i + 1 + k] << (8 * k)
    value >>>= 0
    const tag = prefix & 0xfc
    i += 1 + bytes
    switch (tag) {
      // --- global
      case GLOBAL.USAGE_PAGE:
        g.page = value & 0xffff
        break
      case GLOBAL.LOGICAL_MIN:
        g.logicalMin = signed(value, bytes)
        break
      case GLOBAL.LOGICAL_MAX:
        g.logicalMax = signed(value, bytes)
        g.rawMax = value
        g.maxSize = bytes
        break
      case GLOBAL.REPORT_SIZE:
        g.size = value
        break
      case GLOBAL.REPORT_COUNT:
        g.count = value
        break
      case GLOBAL.REPORT_ID:
        if (value === 0 || value > 255) warnings.push(`Report ID ${value} is out of 1–255`)
        g.id = value & 0xff
        usesIds = true
        break
      case GLOBAL.PUSH:
        stack.push({ ...g })
        break
      case GLOBAL.POP:
        if (stack.length) g = stack.pop()!
        else warnings.push("Pop with nothing pushed")
        break
      // --- local
      case LOCAL.USAGE:
        usages.push(bytes === 4 ? { page: value >>> 16, usage: value & 0xffff } : { page: null, usage: value })
        break
      case LOCAL.USAGE_MIN:
        usageMin = bytes === 4 ? value & 0xffff : value
        break
      case LOCAL.USAGE_MAX:
        usageMax = bytes === 4 ? value & 0xffff : value
        break
      // --- main
      case MAIN.COLLECTION:
        if (depth === 0 && value === APPLICATION && usages.length) applications.push({ page: usages[0].page ?? g.page, usage: usages[0].usage })
        depth++
        usages = []
        usageMin = usageMax = null
        break
      case MAIN.END_COLLECTION:
        if (depth === 0) warnings.push("End Collection with no collection open")
        else depth--
        usages = []
        usageMin = usageMax = null
        break
      case MAIN.INPUT:
      case MAIN.OUTPUT:
      case MAIN.FEATURE: {
        const kind: HidReportKind = tag === MAIN.INPUT ? "input" : tag === MAIN.OUTPUT ? "output" : "feature"
        const r = reportOf(kind, g.id)
        const logicalMax = g.logicalMax < g.logicalMin ? g.rawMax : g.logicalMax
        const field: HidField = {
          offset: r.bits,
          size: g.size,
          count: g.count,
          page: usages[0]?.page ?? g.page,
          usages: usages.map((u) => u.usage),
          usageMin,
          usageMax,
          logicalMin: g.logicalMin,
          logicalMax,
          constant: (value & 1) !== 0,
          variable: (value & 2) !== 0,
          relative: (value & 4) !== 0,
        }
        r.bits += g.size * g.count
        r.fields.push(field)
        usages = []
        usageMin = usageMax = null
        break
      }
      default:
        break
    }
  }
  if (depth > 0) warnings.push(`${depth} collection${depth > 1 ? "s" : ""} left open`)
  for (const r of reports.values()) if (r.bits % 8) warnings.push(`${r.kind} report ${r.id} is ${r.bits} bits, not whole bytes`)
  return { usesIds, reports: [...reports.values()], applications, warnings }
}

/** Bytes of a report on the wire, the ID byte included when the device uses IDs. */
export const reportBytes = (layout: HidLayout, r: HidReport) => (layout.usesIds ? 1 : 0) + Math.ceil(r.bits / 8)

function readBits(data: Uint8Array, offset: number, size: number): number {
  let v = 0
  for (let b = 0; b < size; b++) {
    const bit = offset + b
    if ((data[bit >>> 3] ?? 0) & (1 << (bit & 7))) v += 2 ** b
  }
  return v
}

function writeBits(data: Uint8Array, offset: number, size: number, value: number) {
  for (let b = 0; b < size; b++) {
    const bit = offset + b
    const on = Math.floor(value / 2 ** b) % 2 !== 0
    if (on) data[bit >>> 3] |= 1 << (bit & 7)
    else data[bit >>> 3] &= ~(1 << (bit & 7))
  }
}

/** The usage of element `i` of a variable field, or of array index `v`. */
function usageAt(f: HidField, i: number): number | null {
  if (f.usageMin !== null) {
    const u = f.usageMin + i
    return f.usageMax !== null && u > f.usageMax ? null : u
  }
  if (!f.usages.length) return null
  return f.usages[Math.min(i, f.usages.length - 1)]
}

/** One value a report carries: a variable's reading, or a usage an array field reports as on. */
export type HidValue = { page: number; usage: number; value: number; relative: boolean; array: boolean }

/** The report a packet is, by ID (the first byte when the device uses IDs). */
export function findReport(layout: HidLayout, kind: HidReportKind, data: Uint8Array): HidReport | null {
  const id = layout.usesIds ? (data[0] ?? 0) : 0
  return layout.reports.find((r) => r.kind === kind && r.id === id) ?? null
}

/**
 * What a report says: each variable field's values (signed when the logical range goes below
 * zero), and each array field's pressed usages — an index inside the logical range, never 0
 * ("no event") or the ErrorRollOver 1 of a keyboard that has too many keys down.
 */
export function decodeReport(layout: HidLayout, kind: HidReportKind, data: Uint8Array): { report: HidReport; values: HidValue[] } | null {
  const report = findReport(layout, kind, data)
  if (!report) return null
  const body = layout.usesIds ? data.subarray(1) : data
  const values: HidValue[] = []
  for (const f of report.fields) {
    if (f.constant) continue
    for (let i = 0; i < f.count; i++) {
      let raw = readBits(body, f.offset + i * f.size, f.size)
      if (f.logicalMin < 0 && f.size < 32 && raw >= 2 ** (f.size - 1)) raw -= 2 ** f.size
      if (f.variable) {
        const usage = usageAt(f, i)
        if (usage !== null) values.push({ page: f.page, usage, value: raw, relative: f.relative, array: false })
      } else {
        if (raw < f.logicalMin || raw > f.logicalMax) continue
        const usage = usageAt(f, raw - f.logicalMin)
        if (usage === null || usage === 0) continue
        if (f.page === PAGE.KEYBOARD && usage <= 3) continue
        values.push({ page: f.page, usage, value: 1, relative: false, array: true })
      }
    }
  }
  return { report, values }
}

/**
 * A report of `kind`/`id` with the given values set (variables by usage; array fields filled with
 * the usages listed as on, in order), everything else 0: what the OS sends for an output report.
 */
export function encodeReport(layout: HidLayout, kind: HidReportKind, id: number, set: { page: number; usage: number; value: number }[]): Uint8Array | null {
  const report = layout.reports.find((r) => r.kind === kind && r.id === id)
  if (!report) return null
  const out = new Uint8Array(reportBytes(layout, report))
  if (layout.usesIds) out[0] = id
  const body = layout.usesIds ? out.subarray(1) : out
  for (const f of report.fields) {
    if (f.constant) continue
    if (f.variable) {
      for (let i = 0; i < f.count; i++) {
        const usage = usageAt(f, i)
        const v = set.find((s) => s.page === f.page && s.usage === usage)
        if (v) writeBits(body, f.offset + i * f.size, f.size, v.value < 0 ? v.value + 2 ** f.size : v.value)
      }
    } else {
      const on = set.filter((s) => s.page === f.page && s.value)
      for (let i = 0; i < f.count && i < on.length; i++) {
        const index = f.usageMin !== null ? on[i].usage - f.usageMin : f.usages.indexOf(on[i].usage)
        if (index >= 0) writeBits(body, f.offset + i * f.size, f.size, index + f.logicalMin)
      }
    }
  }
  return out
}

// --- usages a person would recognise --------------------------------------------------------

export const PAGE = { GENERIC_DESKTOP: 0x01, KEYBOARD: 0x07, LED: 0x08, BUTTON: 0x09, CONSUMER: 0x0c } as const
export const LED = { NUM_LOCK: 1, CAPS_LOCK: 2, SCROLL_LOCK: 3 } as const
/** The lock keys' usages on the Keyboard page, and which lock each flips. */
export const LOCK_KEYS = [
  [0x53, "num"],
  [0x39, "caps"],
  [0x47, "scroll"],
] as const

/** Which lock LEDs a layout's output reports have: a keyboard without them is told nothing. */
export function ledReportOf(layout: HidLayout): HidReport | null {
  return layout.reports.find((r) => r.kind === "output" && r.fields.some((f) => f.page === PAGE.LED && !f.constant)) ?? null
}

/** The LED output report for the given locks, as the OS sends it (null: the device has no LEDs). */
export function hidLedReport(layout: HidLayout, locks: { num: boolean; caps: boolean; scroll: boolean }): Uint8Array | null {
  const r = ledReportOf(layout)
  if (!r) return null
  return encodeReport(layout, "output", r.id, [
    { page: PAGE.LED, usage: LED.NUM_LOCK, value: locks.num ? 1 : 0 },
    { page: PAGE.LED, usage: LED.CAPS_LOCK, value: locks.caps ? 1 : 0 },
    { page: PAGE.LED, usage: LED.SCROLL_LOCK, value: locks.scroll ? 1 : 0 },
  ])
}

/** What the device is, from its first application collection (HID Usage Tables 1.4). */
export function hidKindOf(layout: HidLayout): "keyboard" | "mouse" | "joystick" | "gamepad" | "keypad" | "system control" | "consumer control" | "vendor HID" | "HID device" {
  const a = layout.applications[0]
  if (!a) return "HID device"
  if (a.page === PAGE.GENERIC_DESKTOP) {
    const k = ({ 0x02: "mouse", 0x04: "joystick", 0x05: "gamepad", 0x06: "keyboard", 0x07: "keypad", 0x80: "system control" } as const)[a.usage as 2]
    if (k) return k
  }
  if (a.page === PAGE.CONSUMER) return "consumer control"
  if (a.page >= 0xff00) return "vendor HID"
  return "HID device"
}

/** HID Usage Tables 1.4 §10, Keyboard/Keypad page: the US layout's key caps, unshifted and shifted. */
const KEYS: Record<number, [string, string?, string?]> = {}
for (let u = 0x04; u <= 0x1d; u++) {
  const c = String.fromCharCode(0x61 + u - 0x04)
  KEYS[u] = [c.toUpperCase(), c, c.toUpperCase()]
}
"1234567890".split("").forEach((d, i) => (KEYS[0x1e + i] = [d, d, "!@#$%^&*()"[i]]))
Object.assign(KEYS, {
  0x28: ["Enter", "\n", "\n"],
  0x29: ["Esc"],
  0x2a: ["Backspace"],
  0x2b: ["Tab", "\t", "\t"],
  0x2c: ["Space", " ", " "],
  0x2d: ["-", "-", "_"],
  0x2e: ["=", "=", "+"],
  0x2f: ["[", "[", "{"],
  0x30: ["]", "]", "}"],
  0x31: ["\\", "\\", "|"],
  0x33: [";", ";", ":"],
  0x34: ["'", "'", '"'],
  0x35: ["`", "`", "~"],
  0x36: [",", ",", "<"],
  0x37: [".", ".", ">"],
  0x38: ["/", "/", "?"],
  0x39: ["Caps Lock"],
  0x46: ["Print Screen"],
  0x47: ["Scroll Lock"],
  0x48: ["Pause"],
  0x49: ["Insert"],
  0x4a: ["Home"],
  0x4b: ["Page Up"],
  0x4c: ["Delete"],
  0x4d: ["End"],
  0x4e: ["Page Down"],
  0x4f: ["→"],
  0x50: ["←"],
  0x51: ["↓"],
  0x52: ["↑"],
  0x53: ["Num Lock"],
  0x54: ["Keypad /", "/", "/"],
  0x55: ["Keypad *", "*", "*"],
  0x56: ["Keypad -", "-", "-"],
  0x57: ["Keypad +", "+", "+"],
  0x58: ["Keypad Enter", "\n", "\n"],
  0x63: ["Keypad .", ".", "."],
  0x65: ["Menu"],
})
for (let n = 1; n <= 12; n++) KEYS[0x3a + n - 1] = [`F${n}`]
for (let n = 1; n <= 9; n++) KEYS[0x59 + n - 1] = [`Keypad ${n}`, String(n), String(n)]
KEYS[0x62] = ["Keypad 0", "0", "0"]
const MODIFIERS = ["Left Ctrl", "Left Shift", "Left Alt", "Left GUI", "Right Ctrl", "Right Shift", "Right Alt", "Right GUI"]

/** A key's name: "A", "Enter", "Left Shift", "F5"; an unknown usage by number. */
export function keyName(usage: number): string {
  if (usage >= 0xe0 && usage <= 0xe7) return MODIFIERS[usage - 0xe0]
  return KEYS[usage]?.[0] ?? `key 0x${usage.toString(16).padStart(2, "0")}`
}

/** The character a key types on a US layout, or null (a function key, a modifier). Caps Lock shifts letters only. */
export function keyChar(usage: number, shift: boolean, caps = false): string | null {
  const k = KEYS[usage]
  if (!k || k.length < 2) return null
  const letter = usage >= 0x04 && usage <= 0x1d
  const up = letter ? shift !== caps : shift
  return (up ? k[2] : k[1]) ?? null
}

const CONSUMER: Record<number, string> = {
  0xb5: "Next Track",
  0xb6: "Previous Track",
  0xb7: "Stop",
  0xcd: "Play/Pause",
  0xe2: "Mute",
  0xe9: "Volume Up",
  0xea: "Volume Down",
  0x6f: "Brightness Up",
  0x70: "Brightness Down",
  0x192: "Calculator",
  0x223: "Home",
}
const DESKTOP: Record<number, string> = { 0x30: "X", 0x31: "Y", 0x32: "Z", 0x33: "Rx", 0x34: "Ry", 0x35: "Rz", 0x36: "Slider", 0x37: "Dial", 0x38: "Wheel", 0x39: "Hat switch", 0x81: "System Power Down", 0x82: "System Sleep", 0x83: "System Wake Up" }

/** A usage as Linux's hid-debug or a USB analyser would name it. */
export function usageName(page: number, usage: number): string {
  switch (page) {
    case PAGE.KEYBOARD:
      return keyName(usage)
    case PAGE.BUTTON:
      return `Button ${usage}`
    case PAGE.LED:
      return ({ 1: "Num Lock", 2: "Caps Lock", 3: "Scroll Lock", 4: "Compose", 5: "Kana" } as Record<number, string>)[usage] ?? `LED ${usage}`
    case PAGE.GENERIC_DESKTOP:
      return DESKTOP[usage] ?? `Generic Desktop 0x${usage.toString(16)}`
    case PAGE.CONSUMER:
      return CONSUMER[usage] ?? `Consumer 0x${usage.toString(16)}`
  }
  return `${page >= 0xff00 ? "Vendor" : "Page"} 0x${page.toString(16).padStart(4, "0")}:0x${usage.toString(16)}`
}
