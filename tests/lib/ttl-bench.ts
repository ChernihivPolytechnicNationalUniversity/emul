import { LogicStore } from "@/components/logic/logic-store"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import type { TtlSnapshot } from "@/sim/ttl"

export const NS = 1e-9
export const US = 1e-6

export type Pulse = { at: number; width: number; period?: number; low?: boolean }
export type End = { volts: number; ohms?: number } | { level: boolean } | { pulse: Pulse; ohms?: number; farads?: number } | { farads: number } | { pin: string }

export const GND: End = { volts: 0 }
export const VCC: End = { volts: 5 }
export const each = (pins: readonly string[], end: End): Record<string, End> => Object.fromEntries(pins.map((p) => [p, end]))
export const inputsOf = (def: string) => getDef(def)!.pins.filter((p) => p.side === "left").map((p) => p.id)
export const outputsOf = (def: string) => getDef(def)!.pins.filter((p) => p.side === "right").map((p) => p.id)

const COLUMN = 8

export function ttlBench(def: string, ends: Record<string, End>, { volts = 5, adaptive = false, precision = 1, watch = [] as string[], id = "" } = {}) {
  const b = builder(GRID)
  const X = 120
  const Y = 40
  const chip = getDef(def)!
  const u = b.place(def, X, Y)
  if (id) u.id = id
  const at = Object.fromEntries(chip.pins.map((p) => [p.id, { x: X + p.x, y: Y + p.y, side: p.side === "left" ? -1 : 1 }]))
  const below = Y + chip.height + 6
  const rail = (x: number, y: number, v: number) => b.place("supply", x - 1, y - 2, { value: `${v} V`, voltage: `${v} V`, rint: "1 mΩ", imax: "10 A" })
  rail(at.VCC.x, at.VCC.y, volts)
  b.place("ground", at.GND.x - 1, at.GND.y)
  const switches = new Map<string, string>()
  let column = 0
  for (const [pin, end] of Object.entries(ends)) {
    const p = at[pin]
    const near = p.x + p.side * (4 + COLUMN * column++)
    if ("volts" in end && end.ohms === undefined) b.wire(u, pin, rail(near, p.y, end.volts), "V")
    else if ("volts" in end) {
      const far = near + p.side * 4
      const r = b.place("resistor", Math.min(near, far), p.y - 1, { value: `${end.ohms} Ω` })
      b.wire(u, pin, r, p.side < 0 ? "2" : "1")
      b.wire(r, p.side < 0 ? "1" : "2", rail(far + p.side * 2, p.y, end.volts), "V")
    } else if ("level" in end) {
      const s = b.place("logic-state", near - 3, p.y - 1, { vdd: "5 V" })
      switches.set(pin, partKey(s.id, "S"))
      b.wire(s, "OUT", u, pin)
    } else if ("pulse" in end) {
      const { at: first, width, low, period = low ? first + width : 1 } = end.pulse
      const high = low ? period - width : width
      const rise = low ? (first + width) % period : first
      const s = b.place("pulse-source", near - 1, below, { high: "5 V", low: "0 V", freq: `${1 / period} Hz`, width: `${high / NS} ns`, delay: `${rise / NS} ns`, rint: `${end.ohms ?? 1} Ω` })
      b.wire(s, "+", u, pin, [[near, p.y]])
      b.place("ground", near - 1, below + 4)
      if (end.farads) {
        b.wire(s, "+", b.place("capacitor", near + 2, below + 1, { value: `${end.farads * 1e12} pF` }), "1", [[near + 2, below]])
        b.place("ground", near + 5, below + 2)
      }
    } else if ("farads" in end) {
      b.wire(u, pin, b.place("capacitor", near, p.y - 1, { value: `${end.farads * 1e12} pF` }), "1")
      b.place("ground", near + 3, p.y)
    } else {
      const q = at[end.pin]
      const [left, right] = p.side < 0 ? [pin, end.pin] : [end.pin, pin]
      b.wire(u, right, u, left, [[Math.max(p.x, q.x) + 2, at[right].y], [Math.max(p.x, q.x) + 2, Y - 6 - column], [Math.min(p.x, q.x) - 2, Y - 6 - column], [Math.min(p.x, q.x) - 2, at[left].y]])
    }
  }
  const loop = new SimLoop()
  if (adaptive) loop.setTiming({ mode: "adaptive", precision })
  loop.setDoc(b.doc)
  const parts = { ...b.doc.parts }
  for (const [pin, end] of Object.entries(ends)) if ("level" in end) parts[switches.get(pin)!] = { on: end.level }
  loop.setParts(parts)
  if (watch.length) loop.setProbes(watch.map((pin) => ({ id: pin, a: pinKey(u.id, pin), b: null })))
  loop.setLogic(true)
  loop.setRunning(true)
  const store = new LogicStore()
  let clock = 0
  loop.advance(0)
  let s = loop.snapshot()!
  const run = (seconds: number) => {
    const until = s.time + seconds - 1e-12
    while (s.time < until) {
      loop.advance((clock += Math.min(5, Math.max(0.02, (until - s.time) * 1e3))))
      s = loop.snapshot()!
      if (s.logic) store.push(s.logic, s.traceProbes)
    }
  }
  const digital = () => s.digital[u.id] as TtlSnapshot
  return {
    run,
    set(levels: Record<string, boolean>) {
      for (const [pin, on] of Object.entries(levels)) parts[switches.get(pin)!] = { on }
      loop.setParts({ ...parts })
    },
    time: () => s.time,
    v: (pin: string) => s.pinVoltage[pinKey(u.id, pin)],
    i: (pin: string) => s.pinCurrent[pinKey(u.id, pin)],
    chip: digital,
    warnings: () => digital().warnings.join(" | "),
    damage: () => s.damage[u.id],
    high: (pin: string) => {
      const v = s.pinVoltage[pinKey(u.id, pin)]
      return v > 2 ? true : v < 0.8 ? false : null
    },
    edges(pin: string, from = 0) {
      const e = store.edges(pin)
      const out: { level: boolean; time: number }[] = []
      if (e) for (let k = 0; k < e.count; k++) if (e.times[k] > from) out.push({ level: e.levels[k] > 0, time: e.times[k] })
      return out
    },
  }
}
