import { getDef, partInitial } from "@/schematic/registry"
import { partKey, type PinDef, type PlacedObject, type Schematic } from "@/schematic/types"
import type { PortStatus } from "@/sim/loop"
import type { UsbStatus } from "@/sim/core-host"
import type { HidStatus } from "@/sim/hid-log"
import { parsePad } from "@/mcu/pads"

/**
 * Everything the PC can open as a serial port, in one list: each board's USB-serial bridge (no
 * wires, as when its cable is in a real PC) and each serial terminal wired on the bench (a USB-UART
 * dongle on its own). The Computer tab reads only this; it does not care which kind a source is.
 *
 * A source is keyed the way the simulation keys it: a terminal by its object id, a port by
 * `board:pin` of the bridge's PC end.
 */
export type SerialSource = {
  id: string
  /** A port (a bridge's, or a CDC function of the board's own USB), a wired terminal, or a board's own USB that is no port (yet). */
  kind: "port" | "terminal" | "usb" | "hid"
  /** The part on the bench behind it (the board, or the terminal). */
  object: string
  /** What the PC calls it: COM3, COM4… held for the session. */
  name: string
  /** The part's designator (U1, TERM1). */
  ref: string
  /** "Arduino Uno · ATmega16U2", "Serial terminal · wired". */
  detail: string
  /** A port's cable is in (a terminal on the bench always is). */
  plugged: boolean
  /** The PC has the port open (a terminal on the bench is always listening). */
  open: boolean
  /** The PC's DTR and RTS, asserted. */
  dtr: boolean
  rts: boolean
  /** Asserting DTR resets the board (Uno, Nano: DTR through a capacitor to RESET). */
  resets: boolean
  baud: number
  frame: string
  inverted: boolean
  charset: string
  /** The board's own USB as the PC sees it: on a CDC port, the device; on a "usb" entry, why there is no port. */
  usb?: UsbView
  /** A HID function of the board's own USB (a keyboard, a mouse): what it is and how to read its reports. */
  hid?: HidStatus
}

/** What the PC knows of a board's own USB device, for the Computer tab. */
export type UsbView = {
  state: UsbStatus["state"]
  /** One line, as the OS would put it: "STM32 Virtual ComPort", "Unknown USB Device (Device Descriptor Request Failed)". */
  title: string
  status: UsbStatus | null
  /** The board's cable is in on the bench (whether or not the simulation runs). */
  cable: boolean
  /** What a program on this chip does to start its USB. */
  toStart: string
}

/** How a program of each chip family brings its USB up. */
const USB_START: [RegExp, string][] = [
  [/^rp2350/i, "stdio_init_all with pico_enable_stdio_usb, or TinyUSB's tud_init, with the USB block's 48 MHz clock from PLL_USB"],
  [/^bl616/i, "usbd_initialize of the Bouffalo SDK"],
]
export const usbStart = (chip: string) => USB_START.find(([name]) => name.test(chip))?.[1] ?? "USBD_Start, tud_init, USBDevice.attach, with the OTG FS clock and PA11/PA12 set up"

/** The PC's one-line view of a board's own USB device. */
export function usbTitle(status: UsbStatus | undefined, cable: boolean): string {
  if (!cable) return "unplugged"
  if (!status) return "not running"
  if (status.state === "unpowered") return "unplugged"
  switch (status.state) {
    case "detached":
      return "No device: nothing pulls D+ up"
    case "enumerating":
      return "Enumerating…"
    case "failed":
      return status.failure?.windows.replace(/ — Code \d+$/, "") ?? "Unknown USB Device"
    case "configured": {
      const d = status.device
      const fns = (d?.functions ?? []).map((f) => (f.kind === "cdc" ? "CDC serial" : f.kind === "hid" ? `HID ${f.usage}` : null)).filter(Boolean)
      return `${d?.product ?? "USB device"} · ${fns.length ? fns.join(", ") : "no driver for it"}`
    }
  }
}

/** What a PC's device list calls a HID function. */
export function hidName(usage: string): string {
  switch (usage) {
    case "keyboard":
    case "keypad":
      return "Keyboard"
    case "mouse":
      return "Mouse"
    case "joystick":
    case "gamepad":
      return "Game controller"
    case "consumer control":
      return "Media keys"
    default:
      return "HID"
  }
}

export type PortFormat = { baud: number; frame: string }
export const DEFAULT_PORT_FORMAT: PortFormat = { baud: 115200, frame: "8N1" }

/** The baud rates a terminal app offers; any other can be typed. */
export const BAUDS = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 74880, 115200, 230400, 250000, 460800, 500000, 921600, 1000000, 2000000]
export const FRAMES = ["8N1", "8E1", "8O1", "8N2", "7E1", "7O1", "7N1", "7E2", "7O2", "8E2", "8O2", "8N1.5", "6N1", "5N1"]

/**
 * COM numbers for the session: a source keeps its number while it exists and a number is never
 * handed out again, so "COM5" in a lab write-up stays the same port. Numbering starts at 3, as on
 * a PC whose COM1 and COM2 are taken by the machine.
 */
export class PortNamer {
  private names = new Map<string, number>()
  private next = 3

  name(id: string): string {
    let n = this.names.get(id)
    if (n === undefined) {
      n = this.next++
      this.names.set(id, n)
    }
    return `COM${n}`
  }
}

/** The bridge pin behind a board's USB connector, if it has one. */
export function bridgeOf(obj: PlacedObject): { pin: string; chip: string; jumper: PinDef["hostJumper"]; baud: number; resets: boolean } | null {
  const out = getDef(obj.def)?.pins.find((p) => p.hostSerial === "out")
  return out ? { pin: out.id, chip: out.hostChip ?? "USB-serial", jumper: out.hostJumper, baud: out.hostBaud ?? DEFAULT_PORT_FORMAT.baud, resets: out.hostDtr !== undefined && out.hostDtrResets !== false } : null
}

/** "Arduino Uno · ATmega16U2"; a part named after its bridge (a USB-UART adapter) is not named twice. */
export const sourceDetail = (name: string, chip: string) => (name.includes(chip) ? name : `${name} · ${chip}`)

/** The ports a run opens by itself: every one with its cable in, but those the user closed. */
export const unopenedPorts = (sources: readonly SerialSource[], closedByUser: ReadonlySet<string>) =>
  sources.filter((s) => s.kind === "port" && s.plugged && !s.open && !closedByUser.has(s.id)).map((s) => s.id)

export const portId = (board: string, pin: string) => `${board}:${pin}`

/**
 * The sources on this bench, boards first in their designator order, then the wired terminals.
 * Line settings come from the running simulation when it has them, else from what the user set.
 */
export function serialSources(
  doc: Schematic,
  ports: Record<string, PortStatus>,
  formats: ReadonlyMap<string, PortFormat>,
  namer: PortNamer,
  usbOf: (object: string) => UsbStatus | undefined = () => undefined,
  hids: Record<string, HidStatus> = {},
): SerialSource[] {
  const out: SerialSource[] = []
  const byRef = [...doc.objects].sort((a, b) => (a.props?.ref ?? "").localeCompare(b.props?.ref ?? "", undefined, { numeric: true }))
  for (const obj of byRef) {
    const native = getDef(obj.def)?.nativeUsb
    if (native) out.push(...nativeSources(doc, obj, native.part, ports, formats, namer, usbOf(obj.id), hids))
    const bridge = bridgeOf(obj)
    if (!bridge) continue
    const def = getDef(obj.def)!
    const id = portId(obj.id, bridge.pin)
    const status = ports[id]
    const format = formats.get(id) ?? (status ? { baud: status.baud, frame: status.frame } : { ...DEFAULT_PORT_FORMAT, baud: bridge.baud })
    out.push({
      id,
      kind: "port",
      object: obj.id,
      name: namer.name(id),
      ref: obj.props?.ref ?? "",
      detail: sourceDetail(def.name, bridge.chip),
      plugged: status ? status.plugged : doc.parts[partKey(obj.id, "USB")]?.on !== false && (!bridge.jumper || (doc.parts[partKey(obj.id, bridge.jumper.part)]?.on !== false) === bridge.jumper.on),
      open: status?.open ?? false,
      dtr: status?.dtr ?? false,
      rts: status?.rts ?? false,
      resets: status ? status.resets : bridge.resets,
      baud: format.baud,
      frame: format.frame,
      inverted: false,
      charset: "utf-8",
    })
  }
  for (const obj of byRef) {
    if (obj.def !== "serial-terminal") continue
    out.push({
      id: obj.id,
      kind: "terminal",
      object: obj.id,
      name: namer.name(obj.id),
      ref: obj.props?.ref ?? "",
      detail: "Serial terminal · wired",
      plugged: true,
      open: true,
      dtr: false,
      rts: false,
      resets: false,
      baud: Number(obj.props?.baud) || 115200,
      frame: obj.props?.format || "8N1",
      inverted: obj.props?.invert === "true",
      charset: obj.props?.charset || "utf-8",
    })
  }
  return out
}

/**
 * A board's own USB in the PC's list: the device itself first (what the PC sees — unplugged, nothing
 * on D+, a failed enumeration, the product and its functions — why, and the USB log), then each CDC
 * function it enumerated as a port and each HID function (kept, greyed, while the device is gone, as
 * a terminal app keeps the name it had open).
 */
function nativeSources(
  doc: Schematic,
  obj: PlacedObject,
  part: string,
  ports: Record<string, PortStatus>,
  formats: ReadonlyMap<string, PortFormat>,
  namer: PortNamer,
  status: UsbStatus | undefined,
  hids: Record<string, HidStatus>,
): SerialSource[] {
  const def = getDef(obj.def)!
  // Untouched, the connector is as the board ships it: a Nucleo's CN13 or a Discovery's CN5 starts with no cable in.
  const cable = (doc.parts[partKey(obj.id, part)] ?? partInitial(def, part)).on !== false
  const ref = obj.props?.ref ?? ""
  const mine = Object.entries(ports)
    .filter(([, p]) => p.board === obj.id && p.usb)
    .sort(([, a], [, b]) => a.usb!.fn - b.usb!.fn)
  const out: SerialSource[] = mine.map(([id, p]) => {
    const format = formats.get(id) ?? { baud: p.baud, frame: p.frame }
    const product = p.usb!.product ?? "USB serial"
    return {
      id,
      kind: "port",
      object: obj.id,
      name: namer.name(id),
      ref,
      detail: `${product} · USB CDC`,
      plugged: p.plugged,
      open: p.open,
      dtr: p.dtr,
      rts: p.rts,
      resets: false,
      baud: format.baud,
      frame: format.frame,
      inverted: false,
      charset: "utf-8",
      usb: { state: status?.state ?? "unpowered", title: product, status: status ?? null, cable, toStart: usbStart(def.chip ?? "") },
    } satisfies SerialSource
  })
  const myHids = Object.entries(hids)
    .filter(([, h]) => h.board === obj.id)
    .sort(([, a], [, b]) => a.fn - b.fn)
  for (const [id, h] of myHids)
    out.push({
      id,
      kind: "hid",
      object: obj.id,
      name: hidName(h.usage),
      ref,
      detail: `${h.product ?? "USB device"} · HID ${h.usage}`,
      plugged: h.present,
      open: h.present,
      dtr: false,
      rts: false,
      resets: false,
      baud: 0,
      frame: "",
      inverted: false,
      charset: "utf-8",
      usb: { state: status?.state ?? "unpowered", title: h.product ?? "USB device", status: status ?? null, cable, toStart: usbStart(def.chip ?? "") },
      hid: h,
    })
  // The device itself, ahead of its functions, as Device Manager lists a composite device: what the
  // PC made of it, why it does not work, and its USB log.
  const gone = !cable || status?.state === "unpowered"
  {
    const id = `${obj.id}:${part}`
    out.unshift({
      id,
      kind: "usb",
      object: obj.id,
      name: "USB",
      ref,
      detail: `${def.name} · ${usbTitle(status, cable)}`,
      plugged: !gone,
      open: false,
      dtr: false,
      rts: false,
      resets: false,
      baud: 0,
      frame: "",
      inverted: false,
      charset: "utf-8",
      usb: { state: gone || !status ? "unpowered" : status.state, title: usbTitle(status, cable), status: status ?? null, cable, toStart: usbStart(def.chip ?? "") },
    })
  }
  return out
}

/** "41 42 0d 0a", "0x41,0x42", "4142": the bytes a hex input means, or null when it is not hex. */
export function parseHex(input: string): number[] | null {
  const cleaned = input.replace(/0x/gi, " ").replace(/[,;:]/g, " ").trim()
  if (!cleaned) return []
  const tokens = cleaned.split(/\s+/)
  const bytes: number[] = []
  for (const tok of tokens) {
    if (!/^[0-9a-f]+$/i.test(tok)) return null
    // An unbroken run reads two digits a byte; an odd length has no sensible split.
    if (tok.length > 2) {
      if (tok.length % 2) return null
      for (let i = 0; i < tok.length; i += 2) bytes.push(parseInt(tok.slice(i, i + 2), 16))
    } else bytes.push(parseInt(tok, 16))
  }
  return bytes
}

export type LineEnding = "none" | "lf" | "cr" | "crlf"
export const LINE_ENDINGS: { value: LineEnding; label: string; chars: string }[] = [
  { value: "none", label: "No line ending", chars: "" },
  { value: "lf", label: "LF", chars: "\n" },
  { value: "cr", label: "CR", chars: "\r" },
  { value: "crlf", label: "CR LF", chars: "\r\n" },
]

/**
 * Whether a net carries a source's serial line: a terminal wired to it, or a board's port whose
 * line it is — the bridge's own pins, a header pin on the same MCU pad (a Nucleo's PD8 on the
 * morpho beside its VCP TX), or a pad the running bench finds on the port's line (an Uno's D0/D1
 * behind their 1 kΩ). Any other pin of the board is not the port: its menu does not offer it.
 */
export function sourceOnNet(src: Pick<SerialSource, "kind" | "object">, pins: readonly string[], objects: readonly PlacedObject[], line?: PortStatus["line"]): boolean {
  const mine = pins.filter((k) => k.slice(0, k.lastIndexOf(":")) === src.object)
  if (!mine.length) return false
  if (src.kind === "terminal") return true
  const obj = objects.find((o) => o.id === src.object)
  const def = obj && getDef(obj.def)
  if (!def) return false
  const bridgePads = new Set(def.pins.filter((p) => p.hostSerial && p.mcu).map((p) => p.mcu!))
  const linePads = new Set([...(line?.listen ?? []), ...(line?.drive ?? [])].filter((x) => x.mcu === src.object).map((x) => `${x.pad.port}:${x.pad.pin}`))
  return mine.some((k) => {
    const pin = def.pins.find((p) => p.id === k.slice(k.lastIndexOf(":") + 1))
    if (!pin) return false
    if (pin.hostSerial) return true
    if (pin.mcu && bridgePads.has(pin.mcu)) return true
    const pad = pin.mcu ? parsePad(pin.mcu) : null
    return !!pad && linePads.has(`${pad.port}:${pad.pin}`)
  })
}
