/**
 * USB standard requests and descriptors as a host reads them (USB 2.0 §9.3–§9.6), with the class
 * descriptors the PC's drivers look at: CDC 1.2 functional descriptors (PSTN subclass, §5.2.3),
 * HID 1.11 (§6.2.1) and the Interface Association Descriptor of composite devices (IAD ECN).
 *
 * Parsing is strict where a host is: a descriptor whose bLength runs past the buffer or is
 * shorter than two bytes ends the walk, and what was read up to there is kept with a note, the
 * way Linux's usb_parse_configuration warns ("config 1 has an invalid descriptor of length 0").
 */

export const REQ = {
  GET_STATUS: 0,
  CLEAR_FEATURE: 1,
  SET_FEATURE: 3,
  SET_ADDRESS: 5,
  GET_DESCRIPTOR: 6,
  SET_DESCRIPTOR: 7,
  GET_CONFIGURATION: 8,
  SET_CONFIGURATION: 9,
  GET_INTERFACE: 10,
  SET_INTERFACE: 11,
} as const

export const DESC = {
  DEVICE: 1,
  CONFIGURATION: 2,
  STRING: 3,
  INTERFACE: 4,
  ENDPOINT: 5,
  DEVICE_QUALIFIER: 6,
  OTHER_SPEED: 7,
  IAD: 11,
  BOS: 15,
  HID: 0x21,
  HID_REPORT: 0x22,
  CS_INTERFACE: 0x24,
  CS_ENDPOINT: 0x25,
} as const

/** CDC class requests (CDC PSTN 1.2 §6.3). */
export const CDC_REQ = { SEND_ENCAPSULATED_COMMAND: 0x00, GET_ENCAPSULATED_RESPONSE: 0x01, SET_LINE_CODING: 0x20, GET_LINE_CODING: 0x21, SET_CONTROL_LINE_STATE: 0x22, SEND_BREAK: 0x23 } as const
/** HID class requests (HID 1.11 §7.2). */
export const HID_REQ = { GET_REPORT: 0x01, GET_IDLE: 0x02, GET_PROTOCOL: 0x03, SET_REPORT: 0x09, SET_IDLE: 0x0a, SET_PROTOCOL: 0x0b } as const

export const CLASS = { CDC: 0x02, HID: 0x03, CDC_DATA: 0x0a, MISC: 0xef, VENDOR: 0xff } as const

/** The eight bytes of a SETUP packet (§9.3). */
export type Setup = { bmRequestType: number; bRequest: number; wValue: number; wIndex: number; wLength: number }

export function setupBytes(s: Setup): Uint8Array {
  return Uint8Array.of(s.bmRequestType, s.bRequest, s.wValue & 0xff, s.wValue >>> 8, s.wIndex & 0xff, s.wIndex >>> 8, s.wLength & 0xff, s.wLength >>> 8)
}
export function parseSetup(b: Uint8Array): Setup {
  return { bmRequestType: b[0], bRequest: b[1], wValue: b[2] | (b[3] << 8), wIndex: b[4] | (b[5] << 8), wLength: b[6] | (b[7] << 8) }
}

export const getDescriptor = (type: number, index: number, length: number, langId = 0): Setup => ({ bmRequestType: 0x80, bRequest: REQ.GET_DESCRIPTOR, wValue: (type << 8) | index, wIndex: langId, wLength: length })

/** A request as usbmon/Wireshark would name it, for the transcript. */
export function describeSetup(s: Setup): string {
  const dir = s.bmRequestType & 0x80 ? "IN" : "OUT"
  const kind = (s.bmRequestType >>> 5) & 3
  const hex = (n: number, w = 4) => `0x${n.toString(16).padStart(w, "0")}`
  if (kind === 0) {
    switch (s.bRequest) {
      case REQ.GET_DESCRIPTOR: {
        const type = s.wValue >>> 8
        const name = Object.entries(DESC).find(([, v]) => v === type)?.[0] ?? hex(type, 2)
        return `GET_DESCRIPTOR ${name}${type === DESC.STRING || type === DESC.CONFIGURATION ? ` #${s.wValue & 0xff}` : ""} len ${s.wLength}`
      }
      case REQ.SET_ADDRESS:
        return `SET_ADDRESS ${s.wValue}`
      case REQ.SET_CONFIGURATION:
        return `SET_CONFIGURATION ${s.wValue}`
      case REQ.GET_STATUS:
        return `GET_STATUS`
      case REQ.SET_INTERFACE:
        return `SET_INTERFACE ${s.wIndex} alt ${s.wValue}`
      case REQ.CLEAR_FEATURE:
        return `CLEAR_FEATURE ${s.wValue} on ${hex(s.wIndex, 2)}`
    }
  }
  if (kind === 1) {
    const name = s.bmRequestType & 0x1f ? Object.entries(CDC_REQ).find(([, v]) => v === s.bRequest)?.[0] : undefined
    const hid = Object.entries(HID_REQ).find(([, v]) => v === s.bRequest)?.[0]
    return `class ${name ?? hid ?? hex(s.bRequest, 2)} wValue ${hex(s.wValue)} wIndex ${s.wIndex} len ${s.wLength}`
  }
  return `${dir} ${hex(s.bmRequestType, 2)} ${hex(s.bRequest, 2)} wValue ${hex(s.wValue)} wIndex ${hex(s.wIndex)} len ${s.wLength}`
}

export type DeviceDescriptor = {
  bcdUSB: number
  bDeviceClass: number
  bDeviceSubClass: number
  bDeviceProtocol: number
  bMaxPacketSize0: number
  idVendor: number
  idProduct: number
  bcdDevice: number
  iManufacturer: number
  iProduct: number
  iSerialNumber: number
  bNumConfigurations: number
}

export function parseDevice(b: Uint8Array): DeviceDescriptor | string {
  if (b.length < 8) return `device descriptor of ${b.length} bytes`
  if (b[1] !== DESC.DEVICE) return `type 0x${b[1].toString(16)} where a device descriptor was asked for`
  const w = (i: number) => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8)
  return {
    bcdUSB: w(2),
    bDeviceClass: b[4],
    bDeviceSubClass: b[5],
    bDeviceProtocol: b[6],
    bMaxPacketSize0: b[7],
    idVendor: w(8),
    idProduct: w(10),
    bcdDevice: w(12),
    iManufacturer: b[14] ?? 0,
    iProduct: b[15] ?? 0,
    iSerialNumber: b[16] ?? 0,
    bNumConfigurations: b[17] ?? 0,
  }
}

export type EndpointDescriptor = { bEndpointAddress: number; bmAttributes: number; wMaxPacketSize: number; bInterval: number }
export type TransferType = "control" | "isochronous" | "bulk" | "interrupt"
export const transferType = (e: EndpointDescriptor): TransferType => (["control", "isochronous", "bulk", "interrupt"] as const)[e.bmAttributes & 3]

export type InterfaceDescriptor = {
  bInterfaceNumber: number
  bAlternateSetting: number
  bInterfaceClass: number
  bInterfaceSubClass: number
  bInterfaceProtocol: number
  iInterface: number
  endpoints: EndpointDescriptor[]
  /** Class-specific descriptors that follow it (CDC functional, HID), raw. */
  extra: Uint8Array[]
}

export type Association = { bFirstInterface: number; bInterfaceCount: number; bFunctionClass: number; bFunctionSubClass: number; bFunctionProtocol: number }

export type ConfigDescriptor = {
  wTotalLength: number
  bConfigurationValue: number
  iConfiguration: number
  bmAttributes: number
  /** Milliamps the device asks for (bMaxPower × 2 at full speed). */
  maxPowerMa: number
  interfaces: InterfaceDescriptor[]
  associations: Association[]
  /** What a host would warn about while parsing it. */
  warnings: string[]
}

export function parseConfig(b: Uint8Array): ConfigDescriptor | string {
  if (b.length < 9 || b[1] !== DESC.CONFIGURATION) return `not a configuration descriptor (${b.length} bytes${b.length > 1 ? `, type 0x${b[1].toString(16)}` : ""})`
  const cfg: ConfigDescriptor = {
    wTotalLength: b[2] | (b[3] << 8),
    bConfigurationValue: b[5],
    iConfiguration: b[6],
    bmAttributes: b[7],
    maxPowerMa: b[8] * 2,
    interfaces: [],
    associations: [],
    warnings: [],
  }
  let at = b[0]
  let current: InterfaceDescriptor | null = null
  const end = Math.min(b.length, cfg.wTotalLength)
  while (at + 2 <= end) {
    const len = b[at]
    const type = b[at + 1]
    if (len < 2 || at + len > end) {
      cfg.warnings.push(`invalid descriptor of length ${len} at offset ${at}, skipping the rest`)
      break
    }
    const d = b.subarray(at, at + len)
    if (type === DESC.INTERFACE && len >= 9) {
      current = { bInterfaceNumber: d[2], bAlternateSetting: d[3], bInterfaceClass: d[5], bInterfaceSubClass: d[6], bInterfaceProtocol: d[7], iInterface: d[8], endpoints: [], extra: [] }
      cfg.interfaces.push(current)
    } else if (type === DESC.ENDPOINT && len >= 7) {
      const ep = { bEndpointAddress: d[2], bmAttributes: d[3], wMaxPacketSize: (d[4] | (d[5] << 8)) & 0x7ff, bInterval: d[6] }
      if (!current) cfg.warnings.push(`endpoint 0x${d[2].toString(16)} before any interface`)
      else current.endpoints.push(ep)
    } else if (type === DESC.IAD && len >= 8) {
      cfg.associations.push({ bFirstInterface: d[2], bInterfaceCount: d[3], bFunctionClass: d[4], bFunctionSubClass: d[5], bFunctionProtocol: d[6] })
    } else if (current) current.extra.push(d.slice())
    at += len
  }
  if (b.length < cfg.wTotalLength) cfg.warnings.push(`configuration is ${b.length} of its ${cfg.wTotalLength} bytes`)
  cfg.warnings.push(...endpointCountWarnings(b))
  return cfg
}

/** bNumEndpoints of each interface, checked separately: the parser keeps what is actually there. */
export function endpointCountWarnings(b: Uint8Array): string[] {
  const out: string[] = []
  let at = b[0] ?? 0
  let want: { num: number; count: number; seen: number } | null = null
  const total = Math.min(b.length, b[2] | (b[3] << 8))
  const close = () => {
    if (want && want.seen !== want.count) out.push(`interface ${want.num} declares ${want.count} endpoints, has ${want.seen}`)
  }
  while (at + 2 <= total && b[at] >= 2) {
    if (b[at + 1] === DESC.INTERFACE) {
      close()
      want = { num: b[at + 2], count: b[at + 4], seen: 0 }
    } else if (b[at + 1] === DESC.ENDPOINT && want) want.seen++
    at += b[at]
  }
  close()
  return out
}

/** A string descriptor's UTF-16LE text (§9.6.7). */
export function parseString(b: Uint8Array): string {
  const n = Math.min(b[0] ?? 0, b.length)
  let s = ""
  for (let i = 2; i + 1 < n; i += 2) s += String.fromCharCode(b[i] | (b[i + 1] << 8))
  return s
}

/** The LANGID array of string descriptor 0. */
export function parseLangIds(b: Uint8Array): number[] {
  const out: number[] = []
  for (let i = 2; i + 1 < Math.min(b[0] ?? 0, b.length); i += 2) out.push(b[i] | (b[i + 1] << 8))
  return out
}

/** CDC line coding (PSTN §6.3.11): rate, stop bits 0/1/2 = 1/1.5/2, parity none/odd/even/mark/space, data bits. */
export type LineCoding = { baud: number; stopBits: 0 | 1 | 2; parity: 0 | 1 | 2 | 3 | 4; dataBits: number }
export function lineCodingBytes(c: LineCoding): Uint8Array {
  return Uint8Array.of(c.baud & 0xff, (c.baud >>> 8) & 0xff, (c.baud >>> 16) & 0xff, c.baud >>> 24, c.stopBits, c.parity, c.dataBits)
}
export function parseLineCoding(b: Uint8Array): LineCoding | null {
  if (b.length < 7) return null
  return { baud: (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0, stopBits: b[4] as LineCoding["stopBits"], parity: b[5] as LineCoding["parity"], dataBits: b[6] }
}

/** A HID descriptor's report descriptor length (HID 1.11 §6.2.1). */
export function hidReportLength(extra: Uint8Array[]): number | null {
  for (const d of extra) if (d[1] === DESC.HID && d.length >= 9 && d[6] === DESC.HID_REPORT) return d[7] | (d[8] << 8)
  return null
}

/** Usage page and usage of a report descriptor's first collection: what the OS makes of the device. */
export function hidUsage(report: Uint8Array): { page: number; usage: number } | null {
  let page = -1
  for (let i = 0; i < report.length; ) {
    const prefix = report[i]
    if (prefix === 0xfe) {
      i += 3 + (report[i + 1] ?? 0)
      continue
    }
    const size = [0, 1, 2, 4][prefix & 3]
    let value = 0
    for (let k = 0; k < size; k++) value |= (report[i + 1 + k] ?? 0) << (8 * k)
    const tag = prefix & 0xfc
    if (tag === 0x04) page = value
    else if (tag === 0x08 && page >= 0) return { page, usage: value }
    i += 1 + size
  }
  return null
}

/** What a HID usage is, as a person would say it (HID Usage Tables 1.4, Generic Desktop page 0x01). */
export function hidKind(u: { page: number; usage: number } | null): string {
  if (!u) return "HID device"
  if (u.page === 0x01) return ({ 0x02: "mouse", 0x04: "joystick", 0x05: "gamepad", 0x06: "keyboard", 0x07: "keypad", 0x80: "system control" } as Record<number, string>)[u.usage] ?? "HID device"
  if (u.page === 0x0c) return "consumer control"
  if (u.page >= 0xff00) return "vendor HID"
  return "HID device"
}
