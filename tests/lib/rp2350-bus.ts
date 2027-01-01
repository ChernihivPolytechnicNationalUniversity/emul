import type { Bl616 } from "@/mcu/bl616/mcu"
import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { padAt, put } from "./rp2350"

export type BusEvent = "S" | "P" | `${string}${"+" | "-"}`

type Chip = Rp2350 | Bl616
type Pull = { scl: boolean; sda: boolean }

export class OpenDrain {
  readonly events: BusEvent[] = []
  readonly rises: number[] = []
  readonly falls: number[] = []
  scl = true
  sda = true
  private readonly m: Chip
  private readonly clocks: number[]
  private readonly datas: number[]
  private readonly devices: { pull: Pull; moved: (scl: boolean, sda: boolean, bus: OpenDrain) => void }[] = []
  private bits: number[] = []
  private busy = false
  private again = false

  constructor(m: Chip, sda: number[], scl: number[]) {
    this.m = m
    this.clocks = scl
    this.datas = sda
    for (const p of [...sda, ...scl]) {
      if ("sio" in m) {
        put(m, padAt(p), 0x5a)
        m.gpio.wired |= 1 << p
      } else m.gpio.wired[p] = 1
      m.gpio.setExternal(p, true, undefined)
    }
    const before = m.gpio.onDrive
    m.gpio.onDrive = (p, d) => {
      before(p, d)
      if ([...sda, ...scl].includes(p)) this.solve()
    }
  }
  attach(moved: (scl: boolean, sda: boolean, bus: OpenDrain) => void): Pull {
    const pull = { scl: true, sda: true }
    this.devices.push({ pull, moved })
    return pull
  }

  solve() {
    this.again = true
    if (this.busy) return
    this.busy = true
    while (this.again) {
      this.again = false
      const scl = this.clocks.every((p) => this.m.gpio.drive[p] !== "low") && this.devices.every((d) => d.pull.scl)
      const sda = this.datas.every((p) => this.m.gpio.drive[p] !== "low") && this.devices.every((d) => d.pull.sda)
      const order = scl && !this.scl ? (["sda", "scl"] as const) : (["scl", "sda"] as const)
      for (const line of order) {
        const level = line === "scl" ? scl : sda
        if (this[line] === level) continue
        this[line] = level
        this.watch(line, level)
        for (const p of line === "scl" ? this.clocks : this.datas) this.m.gpio.setExternal(p, level, this.m.gpio.drive[p])
        for (const d of this.devices) d.moved(this.scl, this.sda, this)
        this.again = true
      }
      for (const p of [...this.clocks, ...this.datas]) this.m.gpio.setExternal(p, this.clocks.includes(p) ? this.scl : this.sda, this.m.gpio.drive[p])
    }
    this.busy = false
  }
  private watch(line: "scl" | "sda", level: boolean) {
    if (line === "scl") {
      ;(level ? this.rises : this.falls).push(this.m.time)
      if (!level) return
      this.bits.push(this.sda ? 1 : 0)
      if (this.bits.length < 9) return
      const byte = this.bits.slice(0, 8).reduce((v, b) => v * 2 + b, 0)
      this.events.push(`${byte.toString(16).padStart(2, "0")}${this.bits[8] ? "-" : "+"}`)
      this.bits = []
    } else if (this.scl) {
      this.events.push(level ? "P" : "S")
      this.bits = []
    }
  }
}

export type Target = { got: number[]; reply: number[]; stretch: number; refuse: (n: number) => boolean }

export function i2cTarget(m: Chip, bus: OpenDrain, address: number, ten = false): Target {
  const t: Target = { got: [], reply: [], stretch: 0, refuse: () => false }
  let scl = true
  let sda = true
  let bits = 0
  let shift = 0
  let phase: "off" | "first" | "second" | "write" | "read" = "off"
  let known = false
  let out = 0
  const pull = bus.attach((c, d) => {
    if (c && scl && d !== sda) {
      phase = d ? "off" : "first"
      if (d) known = false
      bits = shift = 0
      pull.sda = true
    } else if (c && !scl && phase !== "off") {
      if (bits < 8) shift = (shift << 1) | (d ? 1 : 0)
      else if (phase === "read" && d) phase = "off"
      bits++
    } else if (!c && scl && phase !== "off") fell()
    scl = c
    sda = d
  })
  const fell = () => {
    if (bits === 8) {
      pull.sda = phase === "read" || !accept()
      if (t.stretch && phase !== "read") {
        pull.scl = false
        waits.push(m.time + t.stretch)
      }
      return
    }
    if (bits === 9) {
      if (phase === "first") phase = shift & 1 ? "read" : ten ? "second" : "write"
      else if (phase === "second") phase = "write"
      bits = shift = 0
      if (phase === "read") out = t.reply.shift() ?? 0xff
    }
    pull.sda = phase !== "read" || ((out >> (7 - bits)) & 1) !== 0
  }
  const accept = () => {
    if (phase === "first") {
      const mine = ten ? shift >> 1 === (0x78 | (address >> 8)) && (!(shift & 1) || known) : shift >> 1 === address
      if (!mine) phase = "off"
      return mine
    }
    if (phase === "second") {
      known = shift === (address & 255)
      if (!known) phase = "off"
      return known
    }
    if (t.refuse(t.got.length)) return false
    t.got.push(shift)
    return true
  }
  const waits: number[] = []
  releases.set(bus, () => {
    if (!waits.length || waits[0] > m.time + 1e-12) return
    waits.shift()
    pull.scl = true
    bus.solve()
  })
  return t
}
const releases = new WeakMap<OpenDrain, () => void>()

export function runBus(m: Chip, bus: OpenDrain, seconds: number, step = 1e-6) {
  const end = m.time + seconds
  while (m.time < end - 1e-12) {
    m.runUntil(Math.min(end, m.time + step))
    releases.get(bus)?.()
  }
}
