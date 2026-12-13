import type { HidChunk, HidDelta, HidStatus } from "@/sim/hid-log"
import { runLabel } from "@/lib/runs"
import { decodeReport, keyChar, keyName, PAGE, usageName, type HidLayout } from "@/usb/hid-report"

/**
 * The page's side of the boards' HID functions: every report this run, decoded as it arrives into
 * rows for the Computer tab's log and into what the PC made of them — the text a keyboard typed into
 * a focused field, the keys it holds, where a mouse moved the pointer, each control's last value.
 */

export type HidRow = { t: number; dir: "in" | "out" | "note"; bytes: number[]; meaning: string }

/** Rows kept per function: the oldest go first. */
export const HID_MAX_ROWS = 20_000
/** Typed text kept: an editor's worth. */
const TEXT_MAX = 64 * 1024
/** The pointer's box in the pane, in mickeys: the pointer stops at its edges as at a screen's. */
export const POINTER_BOX = { w: 640, h: 400 }

export class HidLog {
  readonly rows: HidRow[] = []
  version = 0
  inReports = 0
  outReports = 0
  /** Rows added (not trimmed), for unread counts. */
  added = 0
  /** Keyboard: what it typed (US layout, with the PC's Caps Lock), and the usages held now. */
  typed = ""
  held: number[] = []
  /** The PC's Caps Lock as the last LED report this function was sent said it. */
  private caps = false
  /** Mouse: the pointer (clamped to POINTER_BOX), buttons down, wheel turned. */
  pointer = { x: POINTER_BOX.w / 2, y: POINTER_BOX.h / 2 }
  buttons: number[] = []
  wheel = 0
  /** Anything else: each variable's last value, by its name. */
  values = new Map<string, number>()

  add(c: HidChunk, layout: HidLayout | null) {
    let meaning = c.note ?? ""
    if (c.dir === "in") {
      this.inReports++
      meaning = layout ? this.input(layout, Uint8Array.from(c.bytes)) : "report descriptor not read"
    } else if (c.dir === "out") {
      this.outReports++
      meaning = layout ? this.output(layout, Uint8Array.from(c.bytes)) : ""
    }
    this.rows.push({ t: c.t, dir: c.dir, bytes: c.bytes, meaning })
    if (this.rows.length > HID_MAX_ROWS) this.rows.splice(0, this.rows.length - HID_MAX_ROWS)
    this.added++
    this.version++
  }

  private input(layout: HidLayout, data: Uint8Array): string {
    const d = decodeReport(layout, "input", data)
    if (!d) return layout.usesIds ? `no input report ${data[0]} in the descriptor` : "does not match the descriptor"
    const keys = d.values.filter((v) => v.page === PAGE.KEYBOARD)
    if (keys.length) return this.keyboard(keys.filter((v) => v.value).map((v) => v.usage))
    const parts: string[] = []
    const buttons: number[] = []
    let dx = 0
    let dy = 0
    let moved = false
    for (const v of d.values) {
      if (v.page === PAGE.BUTTON) {
        if (v.value) buttons.push(v.usage)
        continue
      }
      if (v.page === PAGE.GENERIC_DESKTOP && v.relative && (v.usage === 0x30 || v.usage === 0x31 || v.usage === 0x38)) {
        if (v.usage === 0x30) dx = v.value
        else if (v.usage === 0x31) dy = v.value
        else this.wheel += v.value
        if (v.value) parts.push(`${usageName(v.page, v.usage)} ${v.value > 0 ? "+" : ""}${v.value}`)
        moved = true
        continue
      }
      const name = usageName(v.page, v.usage)
      if (v.array) parts.push(name)
      else {
        if (this.values.get(name) !== v.value) parts.push(`${name} ${v.value}`)
        this.values.set(name, v.value)
      }
    }
    if (moved || d.values.some((v) => v.page === PAGE.BUTTON)) {
      this.pointer = { x: clamp(this.pointer.x + dx, 0, POINTER_BOX.w), y: clamp(this.pointer.y + dy, 0, POINTER_BOX.h) }
      const was = this.buttons
      this.buttons = buttons
      for (const b of buttons) if (!was.includes(b)) parts.unshift(`↓ ${usageName(PAGE.BUTTON, b)}`)
      for (const b of was) if (!buttons.includes(b)) parts.unshift(`↑ ${usageName(PAGE.BUTTON, b)}`)
    }
    return parts.join(" · ") || "no change"
  }

  /** Keys newly down type their characters (none with Ctrl, Alt or GUI held: a shortcut). */
  private keyboard(down: number[]): string {
    const was = this.held
    this.held = down
    const pressed = down.filter((u) => !was.includes(u))
    const released = was.filter((u) => !down.includes(u))
    const shift = down.includes(0xe1) || down.includes(0xe5)
    const chord = down.some((u) => u === 0xe0 || u === 0xe2 || u === 0xe3 || u === 0xe4 || u === 0xe6 || u === 0xe7)
    for (const u of pressed) {
      if (u >= 0xe0) continue
      if (u === 0x2a) {
        this.typed = [...this.typed].slice(0, -1).join("")
        continue
      }
      const ch = chord ? null : keyChar(u, shift, this.caps)
      if (ch) this.typed = (this.typed + ch).slice(-TEXT_MAX)
    }
    if (!down.length && was.length) return "↑ all"
    const parts = [...pressed.map((u) => `↓ ${keyName(u)}`), ...released.map((u) => `↑ ${keyName(u)}`)]
    return parts.join(" ") || "no change"
  }

  private output(layout: HidLayout, data: Uint8Array): string {
    const d = decodeReport(layout, "output", data)
    if (!d) return "output report"
    const leds = d.values.filter((v) => v.page === PAGE.LED)
    if (leds.length) {
      this.caps = leds.some((v) => v.usage === 2 && v.value)
      const on = leds.filter((v) => v.value).map((v) => usageName(v.page, v.usage))
      return `LEDs: ${on.join(", ") || "all off"}`
    }
    return d.values.map((v) => `${usageName(v.page, v.usage)} ${v.value}`).join(" · ")
  }

  /** A new run: a separator in the log, the keys and buttons let go (the device starts over too). */
  restart(label: string) {
    this.rows.push({ t: 0, dir: "note", bytes: [], meaning: label })
    this.held = []
    this.buttons = []
    this.caps = false
    this.version++
  }

  clearTyped() {
    this.typed = ""
    this.version++
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export class HidStore {
  private logs = new Map<string, HidLog>()
  private seen = new Map<string, number>()
  version = 0

  push(delta: HidDelta, status: Record<string, HidStatus>) {
    for (const [id, chunks] of Object.entries(delta)) {
      const log = this.get(id)
      const layout = status[id]?.layout ?? null
      for (const c of chunks) log.add(c, layout)
    }
    this.version++
  }

  get(id: string): HidLog {
    let l = this.logs.get(id)
    if (!l) this.logs.set(id, (l = new HidLog()))
    return l
  }

  peek(id: string): HidLog | undefined {
    return this.logs.get(id)
  }

  markSeen(id: string) {
    const l = this.logs.get(id)
    if (l) this.seen.set(id, l.added)
  }

  /** Rows of reports since the function was last looked at. */
  unread(id: string): number {
    const l = this.logs.get(id)
    return l ? l.added - (this.seen.get(id) ?? 0) : 0
  }

  clear(id: string) {
    this.logs.set(id, new HidLog())
    this.seen.delete(id)
    this.version++
  }

  /** A new run of the same bench: each log keeps what it has under a separator, as the serial streams do. */
  restart(run: number, at = new Date()) {
    const label = runLabel(run, at)
    for (const l of this.logs.values()) l.restart(label)
    this.version++
  }

  /** Another bench: everything goes. */
  clearAll() {
    this.logs.clear()
    this.seen.clear()
    this.version++
  }
}
