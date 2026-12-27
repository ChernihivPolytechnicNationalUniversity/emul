import type { Soc } from "../soc"

const DESCRIPTORS = 0x3ff00000
const ADDRESS = 0xfffff
const PARK = 1 << 31
const RESTART = 1 << 30
const START = 1 << 29
const STOP = 1 << 28
const OWNER = 1 << 31
const EOF = 1 << 30
const LENGTH = 0xfff000
const TX_RESET = 1
const RX_RESET = 2
const AUTO_WRITE_BACK = 1 << 6
const WORD_TICKS = 8
export const SLC_INT = { OUT_START: 1 << 8, IN_START: 1 << 9, IN_DONE: 1 << 14, IN_EOF: 1 << 15, OUT_DONE: 1 << 16, OUT_EOF: 1 << 17, IN_ERROR: 1 << 19, OUT_ERROR: 1 << 20, IN_EMPTY: 1 << 21 } as const

export type DmaMemory = { load: (addr: number) => number | null; store: (addr: number, v: number) => boolean }

type Link = { register: number; at: number; next: number; buffer: number; left: number; done: number; eof: boolean; active: boolean }
const idleLink = (): Link => ({ register: 0, at: 0, next: 0, buffer: 0, left: 0, done: 0, eof: false, active: false })

export class Slc {
  private readonly soc: Soc
  private readonly memory: DmaMemory
  private readonly regs = new Map<number, number>()
  private conf = 0
  private raw = 0
  private enabled = 0
  private out = idleLink()
  private in = idleLink()
  private readyAt = 0
  private finishing = false
  private outEof = 0
  private inEof = 0
  onChange: () => void = () => {}

  constructor(soc: Soc, memory: DmaMemory) {
    this.soc = soc
    this.memory = memory
  }
  reset() {
    this.regs.clear()
    this.conf = 0
    this.raw = 0
    this.enabled = 0
    this.out = idleLink()
    this.in = idleLink()
    this.readyAt = 0
    this.finishing = false
    this.outEof = 0
    this.inEof = 0
  }
  get pending() {
    return (this.raw & this.enabled) !== 0
  }
  private raise(bits: number) {
    this.raw |= bits
    if (this.raw & this.enabled) this.soc.levelChanged()
  }
  private open(link: Link, at: number, size: "length" | "capacity"): boolean {
    const [head, buffer, next] = [0, 4, 8].map((o) => this.memory.load(at + o))
    if (head === null || buffer === null || next === null) return false
    Object.assign(link, { at, buffer, next, done: 0, eof: (head & EOF) !== 0, left: ((size === "length" ? head >>> 12 : head) & 0xfff) >> 2, active: true })
    return size === "length" || (head & OWNER) !== 0
  }
  private begin(link: Link, size: "length" | "capacity", v: number) {
    link.register = v & ~(START | STOP | RESTART)
    if (v & STOP) link.active = false
    else if (v & (START | RESTART)) {
      const from = v & START ? DESCRIPTORS + (v & ADDRESS) : link.next
      const out = link === this.out
      link.active = false
      if (out) {
        this.finishing = false
        this.readyAt = this.soc.apb
      }
      if (from && this.open(link, from, size)) this.raise(out ? SLC_INT.OUT_START : SLC_INT.IN_START)
      else {
        link.active = false
        if (out) this.raise(SLC_INT.OUT_ERROR)
      }
    }
    this.onChange()
  }

  get wordsLeft() {
    return this.out.active && !this.finishing ? this.out.left : null
  }
  get busyUntil() {
    return this.out.active ? this.readyAt : Infinity
  }
  settle(now: number) {
    if (!this.finishing || this.readyAt > now) return
    const { at, eof, next } = this.out
    this.finishing = false
    if (this.conf & AUTO_WRITE_BACK) this.memory.store(at, (this.memory.load(at) ?? 0) & ~OWNER)
    if (eof) this.outEof = at
    if (!next) this.out.active = false
    else if (!this.open(this.out, next >>> 0, "length")) {
      this.out.active = false
      this.raise(SLC_INT.OUT_ERROR)
    }
    this.raise(SLC_INT.OUT_DONE | (eof ? SLC_INT.OUT_EOF : 0))
  }
  take(now: number, room: number, push: (word: number) => void) {
    this.settle(now)
    const { out } = this
    if (!out.active || this.finishing || this.readyAt > now) return
    const n = Math.min(room, out.left)
    if (!n && out.left) return
    for (let i = 0; i < n; i++) push(this.memory.load(out.buffer + (out.done + i) * 4) ?? 0)
    out.done += n
    out.left -= n
    this.readyAt = now + Math.max(1, n) * WORD_TICKS
    this.finishing = out.left === 0
  }

  get receiving() {
    return this.in.active
  }
  get roomLeft() {
    return this.in.left
  }
  put(word: number, last: boolean) {
    const link = this.in
    if (!link.active) return
    this.memory.store(link.buffer + link.done * 4, word)
    link.done++
    link.left--
    if (!last && link.left > 0) return
    const { at, done, next } = link
    this.memory.store(at, ((this.memory.load(at) ?? 0) & ~(OWNER | EOF | LENGTH)) | (last ? EOF : 0) | ((done * 4) << 12))
    if (last) this.inEof = at
    this.raise(SLC_INT.IN_DONE | (last ? SLC_INT.IN_EOF : 0))
    if (!next) {
      link.active = false
      this.raise(SLC_INT.IN_EMPTY)
    } else if (!this.open(link, next >>> 0, "capacity")) {
      link.active = false
      this.raise(SLC_INT.IN_ERROR)
    }
  }

  read(offset: number) {
    switch (offset) {
      case 0x00: return this.conf
      case 0x04: return this.raw
      case 0x08: return this.raw & this.enabled
      case 0x0c: return this.enabled
      case 0x24: return this.out.register
      case 0x28: return this.in.register
      case 0x48: return this.outEof
      case 0x4c: return this.inEof
    }
    return this.regs.get(offset) ?? 0
  }
  write(offset: number, v: number) {
    switch (offset) {
      case 0x00:
        this.conf = v
        if (v & RX_RESET) {
          this.out = { ...idleLink(), register: this.out.register }
          this.finishing = false
        }
        if (v & TX_RESET) this.in = { ...idleLink(), register: this.in.register }
        return this.onChange()
      case 0x0c:
        this.enabled = v
        return this.soc.levelChanged()
      case 0x10:
        this.raw &= ~v
        return this.soc.levelChanged()
      case 0x24: return this.begin(this.out, "length", v & ~PARK)
      case 0x28: return this.begin(this.in, "capacity", v & ~PARK)
    }
    this.regs.set(offset, v)
  }
}
