import type { Handshake, InResult, Pid, UsbFunction } from "@/usb/host"
import { IRQ, NEVER, type Peripheral, type Soc } from "../soc"

const DPRAM = 4096
const ENDPOINTS = 16
const BUFFERS = 0x80
const EP0_BUFFER = 0x100
const DOUBLE = 0x40
const AVAILABLE = 1 << 10
const STALL = 1 << 11
const SELECT = 1 << 12
const DATA1 = 1 << 13
const FULL = 1 << 15
const PULLUP = 1 << 16
const EP0_EACH = 1 << 29
const STATUS = { SUSPENDED: 1 << 4, RESUME: 1 << 11, SETUP: 1 << 17, TRANSFER: 1 << 18, RESET: 1 << 19, ACK: 1 << 30, SEQUENCE: 0x80000000 | 0 } as const
const INT = { TRANSFER: 1 << 3, BUFFER: 1 << 4, SEQUENCE: 1 << 5, VBUS: 1 << 11, RESET: 1 << 12, CONNECTION: 1 << 13, SUSPEND: 1 << 14, RESUME: 1 << 15, SETUP: 1 << 16, SOF: 1 << 17, ABORTED: 1 << 18, STALLED: 1 << 19 } as const
const DOUBLE_READ_FIX = 0xf8
const FRAME = 1e-3

/** The USB controller as a full-speed device (RP2350 datasheet §12.7). The host at the other end is `UsbHost`. */
export class Usb implements Peripheral, UsbFunction {
  private readonly soc: Soc
  readonly dpram = new Uint8Array(DPRAM)
  private readonly view = new DataView(this.dpram.buffer)
  private readonly regs = new Map<number, number>()
  private address = 0
  private control = 4
  private sie = 0x8000
  private status = 0
  private buffers = 0
  private second = 0
  private aborted = 0
  private stalled = 0
  private enable = 0
  private force = 0
  private frameSeen = false
  private readonly next = new Uint8Array(2 * ENDPOINTS)
  private epoch: number | null = null
  private frames = 0
  vbus = false
  wakeHost: () => void = () => {}
  onHost: () => void = () => {}

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset() {
    this.regs.clear()
    this.address = this.status = this.buffers = this.second = this.aborted = this.stalled = this.enable = this.force = 0
    this.control = 4
    this.sie = 0x8000
    this.frameSeen = false
    this.next.fill(0)
    this.epoch = null
    this.changed()
  }
  private changed() {
    this.wakeHost()
    this.update()
  }
  setVbus(on: boolean) {
    this.vbus = on
    this.update()
  }

  attached() {
    return (this.control & 1) !== 0 && (this.control & 4) === 0 && (this.sie & PULLUP) !== 0 && ((this.regs.get(0x74) ?? 1) & 1) !== 0 && this.powered && this.soc.clock("usb") > 0
  }
  private get powered() {
    const power = this.regs.get(0x78) ?? 0
    return power & 8 ? (power & 4) !== 0 : this.vbus && ((this.regs.get(0x74) ?? 1) & 8) === 0
  }
  busReset(active: boolean) {
    if (active) {
      this.epoch = null
      this.next.fill(0)
      this.status |= STATUS.RESET
    } else {
      this.epoch = this.soc.time
      this.frames = 0
    }
    this.update()
  }
  setup(addr: number, data: Uint8Array): Handshake {
    if (addr !== (this.address & 127)) return "error"
    this.dpram.set(data.subarray(0, 8), 0)
    this.status |= STATUS.SETUP
    this.regs.delete(0x68)
    this.next[0] = this.next[1] = 0
    this.update()
    return "ack"
  }
  private endpoint(ep: number, out: boolean) {
    const base = 8 * ep + (out ? 4 : 0)
    const own = ep === 0 ? 0x80000000 | (this.sie & (1 << 30)) | (this.sie & EP0_EACH) | ((this.sie >> 1) & (1 << 27)) | EP0_BUFFER : this.view.getInt32(base, true)
    const index = 2 * ep + (out ? 1 : 0)
    return { control: own, at: BUFFERS + base, index, double: (own & (1 << 30)) !== 0 }
  }
  private half(at: number, which: number) {
    return this.view.getUint16(at + 2 * which, true)
  }
  private finish(e: { control: number; at: number; index: number; double: boolean }, which: number, value: number) {
    this.view.setUint16(e.at + 2 * which, value, true)
    if (e.double) this.next[e.index] = which ^ 1
    const each = (e.control & EP0_EACH) !== 0
    const pair = (e.control & (1 << 28)) !== 0 && which === 1
    if (each || pair) {
      this.buffers |= 1 << e.index
      this.second = which ? this.second | (1 << e.index) : this.second & ~(1 << e.index)
    }
    this.status |= STATUS.TRANSFER | STATUS.ACK
    this.update()
  }
  private refuses(ep: number, index: number, value: number) {
    return (value & STALL) !== 0 && (ep !== 0 || (((this.regs.get(0x68) ?? 0) >> index) & 1) !== 0)
  }
  private place(e: { control: number }, which: number) {
    return ((e.control & 0xffc0) + which * DOUBLE) & (DPRAM - 1)
  }
  private note(e: { control: number; index: number }, bit: number) {
    if (!(e.control & bit)) return
    this.stalled |= 1 << e.index
    this.update()
  }
  inToken(addr: number, ep: number): InResult {
    if (addr !== (this.address & 127)) return { kind: "error" }
    const e = this.endpoint(ep, false)
    if (e.control >= 0) return { kind: "error" }
    const which = e.double ? this.next[e.index] : 0
    const value = this.half(e.at, which)
    if (this.refuses(ep, e.index, value)) {
      this.note(e, 1 << 17)
      return { kind: "stall" }
    }
    if (!(value & AVAILABLE) || !(value & FULL)) {
      this.note(e, 1 << 16)
      return { kind: "nak" }
    }
    const from = this.place(e, which)
    const data = this.dpram.slice(from, from + (value & 0x3ff))
    this.finish(e, which, value & ~(AVAILABLE | FULL))
    return { kind: "data", data, pid: value & DATA1 ? 1 : 0 }
  }
  outToken(addr: number, ep: number, data: Uint8Array, pid: Pid): Handshake {
    if (addr !== (this.address & 127)) return "error"
    const e = this.endpoint(ep, true)
    if (e.control >= 0) return "error"
    const which = e.double ? this.next[e.index] : 0
    const value = this.half(e.at, which)
    if (this.refuses(ep, e.index, value)) {
      this.note(e, 1 << 17)
      return "stall"
    }
    if (!(value & AVAILABLE) || value & FULL) {
      this.note(e, 1 << 16)
      return "nak"
    }
    if (pid !== (value & DATA1 ? 1 : 0)) {
      this.status |= STATUS.SEQUENCE
      this.update()
      return "ack"
    }
    const room = value & 0x3ff || 64
    const taken = data.subarray(0, room)
    this.dpram.set(taken, this.place(e, which))
    this.finish(e, which, (value & ~(AVAILABLE | 0x3ff)) | FULL | taken.length)
    return "ack"
  }

  get expiry() {
    return this.epoch !== null && (this.enable & INT.SOF) !== 0 ? this.epoch + (this.frames + 1) * FRAME : NEVER
  }
  expire() {
    if (this.epoch === null) return
    this.frames = Math.floor((this.soc.time - this.epoch) / FRAME + 1e-6)
    this.frameSeen = true
    this.update()
  }
  private get frame() {
    return this.epoch === null ? 0 : Math.floor((this.soc.time - this.epoch) / FRAME) & 0x7ff
  }
  private get raw() {
    const s = this.status
    return (s & STATUS.TRANSFER ? INT.TRANSFER : 0) | (this.buffers ? INT.BUFFER : 0) | (s & STATUS.SEQUENCE ? INT.SEQUENCE : 0) | (s & STATUS.RESET ? INT.RESET : 0) | (s & STATUS.SETUP ? INT.SETUP : 0) | (this.frameSeen ? INT.SOF : 0) | (this.aborted ? INT.ABORTED : 0) | (this.stalled ? INT.STALLED : 0) | (s & STATUS.RESUME ? INT.RESUME : 0)
  }
  private update() {
    this.soc.interrupt(IRQ.USB, ((this.raw & this.enable) | this.force) !== 0)
    this.soc.reschedule()
  }
  readMemory(offset: number) {
    return this.view.getInt32(offset & (DPRAM - 4), true)
  }
  writeMemory(offset: number, v: number, size: 1 | 2 | 4) {
    const at = offset & (DPRAM - 1)
    if (size === 4) this.view.setInt32(at & ~3, v, true)
    else if (size === 2) this.view.setInt16(at & ~1, v, true)
    else this.dpram[at] = v
    if (at >= BUFFERS && at < EP0_BUFFER) {
      const word = at & ~3
      for (const which of [0, 1]) {
        const value = this.half(word, which)
        if (value & SELECT) {
          this.next[(word - BUFFERS) >> 2] = 0
          this.view.setUint16(word + 2 * which, value & ~SELECT, true)
        }
      }
      this.changed()
    }
  }
  peek(offset: number) {
    return offset === 0x48 ? this.frame : this.read(offset)
  }
  read(offset: number) {
    switch (offset) {
      case 0x00: return this.address
      case 0x40: return this.control
      case 0x48:
        this.frameSeen = false
        this.update()
        return this.frame
      case 0x4c: return this.sie
      case 0x50: return this.status | (this.vbus ? 1 : 0) | (this.epoch !== null ? 1 << 16 : 0) | (this.attached() ? 1 << 2 : 0)
      case 0x58: return this.buffers
      case 0x5c: return this.second
      case 0x64: return this.aborted
      case 0x70: return this.stalled
      case 0x88: return this.regs.get(offset) ?? DOUBLE_READ_FIX
      case 0x8c: return this.raw
      case 0x90: return this.enable
      case 0x94: return this.force
      case 0x98: return (this.raw & this.enable) | this.force
      case 0x6c: return this.regs.get(offset) ?? 0x00100010
      case 0x74: return this.regs.get(offset) ?? 1
      case 0x84: return this.regs.get(offset) ?? 0x1f1f
    }
    return this.regs.get(offset) ?? 0
  }
  onHostMode: () => void = () => {}
  write(offset: number, v: number) {
    switch (offset) {
      case 0x00: this.address = v; break
      case 0x40:
        this.control = v
        if (v & 2) this.onHostMode()
        break
      case 0x4c: this.sie = v & ~0x3000; break
      case 0x50: this.status &= ~v; break
      case 0x58: this.buffers &= ~v; break
      case 0x60:
        this.regs.set(offset, v)
        this.aborted |= v
        break
      case 0x64: this.aborted &= ~v; break
      case 0x70: this.stalled &= ~v; break
      case 0x90: this.enable = v; break
      case 0x94: this.force = v; break
      default: this.regs.set(offset, v)
    }
    if (offset === 0x40 || offset === 0x4c || offset === 0x74 || offset === 0x78 || offset === 0x68 || offset === 0x60) this.changed()
    else this.update()
  }
}
