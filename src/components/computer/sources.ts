import { getDef } from "@/schematic/registry"
import { partKey, type PlacedObject, type Schematic } from "@/schematic/types"
import type { PortStatus } from "@/sim/loop"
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
  kind: "port" | "terminal"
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
export function bridgeOf(obj: PlacedObject): { pin: string; chip: string; baud: number; resets: boolean } | null {
  const out = getDef(obj.def)?.pins.find((p) => p.hostSerial === "out")
  return out ? { pin: out.id, chip: out.hostChip ?? "USB-serial", baud: out.hostBaud ?? DEFAULT_PORT_FORMAT.baud, resets: out.hostDtr !== undefined && out.hostDtrResets !== false } : null
}

/** "Arduino Uno · ATmega16U2"; a part named after its bridge (a USB-UART adapter) is not named twice. */
export const sourceDetail = (name: string, chip: string) => (name.includes(chip) ? name : `${name} · ${chip}`)

export const portId = (board: string, pin: string) => `${board}:${pin}`

/**
 * The sources on this bench, boards first in their designator order, then the wired terminals.
 * Line settings come from the running simulation when it has them, else from what the user set.
 */
export function serialSources(doc: Schematic, ports: Record<string, PortStatus>, formats: ReadonlyMap<string, PortFormat>, namer: PortNamer): SerialSource[] {
  const out: SerialSource[] = []
  const byRef = [...doc.objects].sort((a, b) => (a.props?.ref ?? "").localeCompare(b.props?.ref ?? "", undefined, { numeric: true }))
  for (const obj of byRef) {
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
      plugged: status ? status.plugged : doc.parts[partKey(obj.id, "USB")]?.on !== false,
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
