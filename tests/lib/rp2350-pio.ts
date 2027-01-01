import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { idleChip, put, RESETS, selectPin, SET, CLR, word } from "./rp2350"

export const PIO = [0x50200000, 0x50300000, 0x50400000]
export const PIO_FUNCTION = 6
export const FSTAT = 0x04
export const FDEBUG = 0x08
export const FLEVEL = 0x0c
export const TXF = 0x10
export const RXF = 0x20
export const FLAGS = 0x30
export const FLAGS_FORCE = 0x34
export const PADOUT = 0x3c
export const PADOE = 0x40
export const CLKDIV = 0xc8
export const EXECCTRL = 0xcc
export const SHIFTCTRL = 0xd0
export const ADDR = 0xd4
export const INSTR = 0xd8
export const PINCTRL = 0xdc
export const NEXT_MACHINE = 24
const MEMORY = 0x48

export const SRC = { pins: 0, x: 1, y: 2, null: 3, status: 5, isr: 6, osr: 7 } as const
export const DST = { pins: 0, x: 1, y: 2, null: 3, pindirs: 4, pc: 5, isr: 6, exec: 7 } as const
export const MOV = { pins: 0, x: 1, y: 2, pindirs: 3, exec: 4, pc: 5, isr: 6, osr: 7 } as const
export const WHEN = { always: 0, notX: 1, xDec: 2, notY: 3, yDec: 4, xNotY: 5, pin: 6, notOsre: 7 } as const
const field = (v: number) => (v & 31) << 8
export const jmp = (to: number, when = 0, delay = 0) => (when << 5) | to | field(delay)
export const wait = (level: number, source: number, index: number, delay = 0) => 0x2000 | (level << 7) | (source << 5) | index | field(delay)
export const shiftIn = (source: number, bits: number, delay = 0) => 0x4000 | (source << 5) | (bits & 31) | field(delay)
export const shiftOut = (to: number, bits: number, delay = 0) => 0x6000 | (to << 5) | (bits & 31) | field(delay)
export const push = (block = true, ifFull = false) => 0x8000 | (ifFull ? 64 : 0) | (block ? 32 : 0)
export const pull = (block = true, ifEmpty = false, delay = 0) => 0x8080 | (ifEmpty ? 64 : 0) | (block ? 32 : 0) | field(delay)
export const mov = (to: number, from: number, how = 0, delay = 0) => 0xa000 | (to << 5) | (how << 3) | from | field(delay)
export const irq = (index: number, how = 0) => 0xc000 | (how << 5) | index
export const set = (to: number, v: number, delay = 0) => 0xe000 | (to << 5) | v | field(delay)

export type Setup = { program: number[]; at?: number; divider?: number; exec?: number; shift?: number; pins?: number; machine?: number; base?: number }

export function loadMachine(m: Rp2350, { program, at = 0, divider = 1, exec = 0, shift = 0xc0000, pins = 1 << 26, machine = 0, base = PIO[0] }: Setup) {
  program.forEach((w, n) => put(m, base + MEMORY + 4 * (at + n), w))
  const own = base + NEXT_MACHINE * machine
  put(m, own + CLKDIV, Math.round(divider * 256) << 8)
  put(m, own + EXECCTRL, ((at + program.length - 1) << 12) | (at << 7) | exec)
  put(m, own + SHIFTCTRL, shift)
  put(m, own + PINCTRL, pins)
  put(m, own + INSTR, jmp(at))
}
export const startMachines = (m: Rp2350, machines: number, base = PIO[0]) => put(m, base, (machines << 8) | machines)
export const runCycles = (m: Rp2350, cycles: number) => m.runUntil(m.timeAt(m.cycle + cycles))

const FIRST_INPUT = 12
const OUTPUTS = 8
const ones = (count: number) => (count >= 32 ? -1 : (1 << count) - 1)
const turnLeft = (v: number, by: number) => (by & 31 ? (v << (by & 31)) | (v >>> (32 - (by & 31))) : v | 0)
const mirror = (v: number) => Array.from({ length: 32 }, (_, n) => ((v >>> n) & 1) << (31 - n)).reduce((a, b) => a | b, 0)
type Drive = { bits: number; value: number; directions: boolean }

class PlainMachine {
  x = 0
  y = 0
  isr = 0
  osr = 0
  shiftedIn = 0
  shiftedOut = 32
  pc = 0
  delay = 0
  latch = -1
  raised = false
  waitsToPush = false
  readonly tx: number[] = []
  readonly rx: number[] = []
  divider = 256
  exec = 0
  shift = 0
  pins = 0
  origin = 0
  ticks = 1
  on = false

  get due() {
    return this.origin + Math.floor((this.ticks * this.divider) / 256)
  }
  get pullAt() {
    return (this.shift >>> 25) & 31 || 32
  }
  get pushAt() {
    return (this.shift >>> 20) & 31 || 32
  }
  get txDepth() {
    return this.shift < 0 ? 0 : this.shift & (1 << 30) ? 8 : 4
  }
  get rxDepth() {
    return this.shift & (1 << 30) ? 0 : this.shift < 0 ? 8 : 4
  }
}

export class PlainPio {
  readonly memory = new Array<number>(32).fill(0)
  readonly machine = new PlainMachine()
  readonly edges: string[] = []
  pads = 0
  directions = 0
  flags = 0
  private readonly inputs: { at: number; value: number }[] = [{ at: -10, value: 0 }]

  input(at: number, value: number) {
    this.inputs.push({ at, value })
  }
  runTo(cycle: number) {
    const s = this.machine
    while (s.on && s.due <= cycle) {
      const at = s.due
      s.ticks++
      if (s.delay > 0) {
        s.delay--
        this.refill()
      } else this.step(at, s.latch >= 0 ? s.latch : this.memory[s.pc], s.latch >= 0, false)
    }
  }
  force(at: number, word: number) {
    this.step(at, word, true, true)
  }
  private seen(at: number) {
    return this.inputs.filter((i) => i.at <= at - 2).at(-1)!.value
  }
  private refill() {
    const s = this.machine
    if (!(s.shift & (1 << 17)) || s.shiftedOut < s.pullAt || !s.tx.length) return
    s.osr = s.tx.shift()!
    s.shiftedOut = 0
  }
  private pushed() {
    const s = this.machine
    if (s.rx.length >= s.rxDepth) return false
    s.rx.push(s.isr)
    s.isr = s.shiftedIn = 0
    return true
  }
  private source(which: number, at: number) {
    const s = this.machine
    const pins = turnLeft(this.seen(at), 32 - ((s.pins >> 15) & 31))
    const level = (s.exec >> 5) & 3 ? s.rx.length : s.tx.length
    return [s.shift & 31 ? pins & ones(s.shift & 31) : pins, s.x, s.y, 0, 0, level < (s.exec & 31) ? -1 : 0, s.isr, s.osr][which]
  }
  private step(at: number, word: number, executed: boolean, forced: boolean) {
    const s = this.machine
    const sideBits = s.pins >>> 29
    const both = (word >> 8) & 31
    let delay = both & ones(5 - sideBits)
    const drives: Drive[] = []
    const arg = (word >> 5) & 7
    const low = word & 31
    const count = low || 32
    let target = -1
    let latch = -1
    let done = true
    let refills = true
    const place = (value: number, base: number, width: number, directions: boolean) => drives.push({ bits: turnLeft(ones(width), base), value: turnLeft(value, base), directions })
    const kind = word >> 13
    if (kind === 0) {
      const taken = [true, s.x === 0, s.x !== 0, s.y === 0, s.y !== 0, s.x !== s.y, ((this.seen(at) >>> ((s.exec >> 24) & 31)) & 1) === 1, s.shiftedOut < s.pullAt][arg]
      if (arg === WHEN.xDec) s.x = (s.x - 1) | 0
      if (arg === WHEN.yDec) s.y = (s.y - 1) | 0
      if (taken) target = low
    } else if (kind === 1) done = ((this.seen(at) >>> low) & 1) === ((word >> 7) & 1)
    else if (kind === 2) {
      if (!s.waitsToPush) {
        const v = this.source(arg, at) & ones(count)
        s.isr = count === 32 ? v : s.shift & (1 << 18) ? (s.isr >>> count) | (v << (32 - count)) : (s.isr << count) | v
        s.shiftedIn = Math.min(32, s.shiftedIn + count)
      }
      s.waitsToPush = (s.shift & (1 << 16)) !== 0 && s.shiftedIn >= s.pushAt && !this.pushed()
      done = !s.waitsToPush
    } else if (kind === 3) {
      if (s.shift & (1 << 17) && s.shiftedOut >= s.pullAt) {
        done = refills = false
        if (s.tx.length) {
          s.osr = s.tx.shift()!
          s.shiftedOut = 0
        }
      } else {
        const right = (s.shift & (1 << 19)) !== 0
        const v = count === 32 ? s.osr : right ? s.osr & ones(count) : s.osr >>> (32 - count)
        s.osr = count === 32 ? 0 : right ? s.osr >>> count : s.osr << count
        s.shiftedOut = Math.min(32, s.shiftedOut + count)
        if (arg === DST.pins || arg === DST.pindirs) place(v, s.pins & 31, (s.pins >> 20) & 63, arg === DST.pindirs)
        else if (arg === DST.x) s.x = v
        else if (arg === DST.y) s.y = v
        else if (arg === DST.pc) target = v & 31
        else if (arg === DST.isr) {
          s.isr = v
          s.shiftedIn = count
        } else if (arg === DST.exec) {
          latch = v & 0xffff
          delay = 0
        }
      }
    } else if (kind === 4 && word & 128) {
      const wanted = !(word & 64) || s.shiftedOut >= s.pullAt
      const full = (s.shift & (1 << 17)) !== 0 && s.shiftedOut === 0
      if (wanted && !full) {
        if (s.tx.length || !(word & 32)) {
          s.osr = s.tx.shift() ?? s.x
          s.shiftedOut = 0
        } else done = false
      }
    } else if (kind === 4) {
      if ((!(word & 64) || s.shiftedIn >= s.pushAt) && !this.pushed()) {
        if (word & 32) done = false
        else s.isr = s.shiftedIn = 0
      }
    } else if (kind === 5) {
      const from = this.source(word & 7, at)
      const how = (word >> 3) & 3
      const v = how === 1 ? ~from : how === 2 ? mirror(from) : from
      if (arg === MOV.pins || arg === MOV.pindirs) place(v, s.pins & 31, (s.pins >> 20) & 63, arg === MOV.pindirs)
      else if (arg === MOV.x) s.x = v
      else if (arg === MOV.y) s.y = v
      else if (arg === MOV.exec) {
        latch = v & 0xffff
        delay = 0
      } else if (arg === MOV.pc) target = v & 31
      else if (arg === MOV.isr) {
        s.isr = v
        s.shiftedIn = 0
      } else {
        s.osr = v
        s.shiftedOut = 0
      }
    } else if (kind === 6) this.flags = word & 64 ? this.flags & ~(1 << (low & 7)) : this.flags | (1 << (low & 7))
    else if (arg === DST.pins || arg === DST.pindirs) place(low, (s.pins >> 5) & 31, (s.pins >> 26) & 7, arg === DST.pindirs)
    else if (arg === DST.x) s.x = low
    else if (arg === DST.y) s.y = low
    if (sideBits) {
      const optional = (s.exec & (1 << 30)) !== 0
      const width = optional ? sideBits - 1 : sideBits
      const side = both >> (5 - sideBits)
      if (!optional || (side >> width) & 1) place(side & ones(width), (s.pins >> 10) & 31, width, (s.exec & (1 << 29)) !== 0)
    }
    if (refills) this.refill()
    this.apply(at, drives)
    if (!done) return
    s.latch = latch
    if (target >= 0) s.pc = target
    else if (!executed) s.pc = s.pc === ((s.exec >> 12) & 31) ? (s.exec >> 7) & 31 : (s.pc + 1) & 31
    if (!forced) s.delay = delay
  }
  private apply(at: number, drives: Drive[]) {
    let { pads, directions } = this
    for (const d of drives)
      if (d.directions) directions = (directions & ~d.bits) | (d.value & d.bits)
      else pads = (pads & ~d.bits) | (d.value & d.bits)
    const before = driven(this.pads, this.directions)
    this.pads = pads
    this.directions = directions
    if (driven(pads, directions) !== before) this.edges.push(`${at}:${driven(pads, directions)}`)
  }
}
const PINS = (1 << OUTPUTS) - 1
const driven = (pads: number, directions: number) => `${(pads & directions & PINS).toString(16)}/${(directions & PINS).toString(16)}`

export type Meddling = "inputs" | "fifos" | "forced" | "stops"

function dice(seed: number) {
  let v = seed * 7919 + 1
  const roll = (sides: number) => {
    v ^= v << 13
    v ^= v >>> 17
    v ^= v << 5
    return (v >>> 0) % sides
  }
  for (let n = 0; n < 5; n++) roll(2)
  return { roll, pick: <T>(from: readonly T[]) => from[roll(from.length)] }
}

export function randomChip() {
  const m = idleChip()
  for (let p = 0; p < OUTPUTS; p++) selectPin(m, p, PIO_FUNCTION)
  for (let p = FIRST_INPUT; p < FIRST_INPUT + 4; p++) {
    selectPin(m, p, 31)
    m.gpio.wired |= 1 << p
  }
  return m
}

export function playRandomProgram(m: Rp2350, seed: number, meddling: Meddling): string | null {
  const { roll, pick } = dice(seed)
  const plain = new PlainPio()
  const s = plain.machine
  const base = PIO[0]
  for (let p = FIRST_INPUT; p < FIRST_INPUT + 4; p++) m.setPadAt(p, false, m.time)
  put(m, RESETS + SET, 1 << 11)
  put(m, RESETS + CLR, 1 << 11)
  const autopull = roll(3) === 0
  const autopush = roll(3) === 0
  const side = roll(3) === 0 ? 1 + roll(3) : 0
  const length = 3 + roll(8)
  const sources = autopull ? [0, 1, 2, 3, 6] : [0, 1, 2, 3, 6, 7]
  const makers = [
    () => jmp(roll(length), roll(8)),
    () => jmp(roll(length), roll(8)),
    () => jmp(roll(length), roll(8)),
    () => wait(roll(2), 0, FIRST_INPUT + roll(4)),
    () => shiftIn(pick(sources), roll(32)),
    () => shiftOut(pick([0, 1, 2, 3, 4, 6]), roll(32)),
    () => shiftOut(pick([0, 1, 2, 4]), roll(32)),
    () => push(roll(2) === 1, roll(2) === 1),
    () => pull(roll(2) === 1, roll(2) === 1),
    () => mov(pick(sources), pick([...sources, SRC.status]), roll(3)),
    () => irq(roll(8), pick([0, 2])),
    () => set(pick([DST.x, DST.y]), roll(32)),
    () => set(pick([DST.pins, DST.pindirs]), roll(32)),
  ]
  const program = Array.from({ length }, () => pick(makers)() | (roll(3) ? 0 : roll(32) << 8))
  s.divider = 256 * (7 + roll(12)) + (roll(3) ? 0 : roll(256))
  const options = ((FIRST_INPUT + roll(4)) << 24) | (side ? roll(2) << 30 : 0) | (roll(4) ? 0 : 1 << 29) | (roll(2) << 5) | (1 + roll(4))
  s.exec = ((length - 1) << 12) | options
  s.shift = (roll(4) << 18) | (autopull ? 1 << 17 : 0) | (autopush ? 1 << 16 : 0) | (roll(32) << 25) | (roll(32) << 20) | (roll(3) ? 0 : roll(17)) | (roll(5) ? 0 : pick([1 << 30, 1 << 31]))
  s.pins = (side << 29) | (roll(4) << 26) | (roll(4) << 20) | (FIRST_INPUT << 15) | (roll(3) << 10)
  program.forEach((w, n) => (plain.memory[n] = w))
  loadMachine(m, { program, divider: s.divider / 256, exec: options, shift: s.shift, pins: s.pins })
  const words = Array.from({ length: 6 }, () => (roll(2) ? roll(0xffffffff) | 0 : roll(40)))
  const give = (v: number) => {
    put(m, base + TXF, v)
    if (s.tx.length < s.txDepth) s.tx.push(v)
  }
  words.slice(0, roll(5)).forEach(give)

  const seen: string[] = []
  let last = "0/0"
  const refresh = m.gpio.onDrive
  const outputs = () => {
    const now = driven(word(m, base + PADOUT), word(m, base + PADOE))
    if (now !== last) seen.push(`${m.cycle}:${now}`)
    last = now
  }
  m.gpio.onDrive = (p, d) => {
    refresh(p, d)
    outputs()
  }
  s.on = true
  s.origin = m.cycle
  startMachines(m, 1)
  let levels = 0
  let cycle = m.cycle
  const clear = (at: number) => [-3, -2, -1, 0, 1, 2, 3].every((k) => {
    const tick = Math.floor(((at - s.origin) * 256) / s.divider) + k
    const edge = s.origin + Math.floor((tick * s.divider) / 256)
    return tick < 1 || edge < at - 1 || edge > at + 3
  })
  const go = (cycles: number) => {
    cycle += cycles
    while (!clear(cycle)) cycle++
    m.runUntil(m.timeAt(cycle))
    plain.runTo(cycle)
  }
  const meddle: Record<Meddling, () => void> = {
    inputs: () => {},
    fifos: () => {
      if (roll(2)) return give(pick(words))
      const wanted = s.rx.shift()
      if (wanted === undefined) return
      const got = word(m, base + RXF)
      if (got !== wanted >>> 0) problem ??= `cycle ${cycle}: read ${got} from the FIFO, wanted ${wanted >>> 0}`
    },
    forced: () => {
      if (s.latch >= 0) return
      const w = pick([set(DST.x, roll(32)), set(DST.y, roll(32)), mov(MOV.x, SRC.x, 1), jmp(roll(length))])
      put(m, base + INSTR, w)
      plain.force(cycle, w)
    },
    stops: () => {
      put(m, base, 0)
      s.on = false
      go(7 + roll(300))
      put(m, base, 1)
      s.on = true
      while (s.due <= cycle) s.ticks++
    },
  }
  let problem: string | null = null
  for (let n = 0; n < 14 && !problem; n++) {
    go(5 + roll(roll(3) ? 60 : 700))
    if (roll(2)) meddle[meddling]()
    else {
      const p = roll(4)
      levels ^= 1 << (FIRST_INPUT + p)
      m.setPadAt(FIRST_INPUT + p, ((levels >> (FIRST_INPUT + p)) & 1) === 1, m.time)
      plain.input(cycle, levels)
    }
    const state = [word(m, base + PADOUT), word(m, base + PADOE), word(m, base + FLAGS), word(m, base + FLEVEL) >> 4].join()
    const wanted = [plain.pads >>> 0, plain.directions >>> 0, plain.flags, s.rx.length].join()
    if (state !== wanted) problem ??= `cycle ${cycle}: pads, directions, flags, RX level ${state}, wanted ${wanted}`
  }
  m.gpio.onDrive = refresh
  put(m, base, 0)
  const own = seen.length === plain.edges.length ? seen.findIndex((e, n) => e !== plain.edges[n]) : Math.min(seen.length, plain.edges.length)
  return problem ?? (own < 0 ? null : `output ${own} of ${plain.edges.length}: ${seen[own]}, wanted ${plain.edges[own]}`)
}
