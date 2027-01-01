import type { Bytes } from "../../riscv/chip"
import type { Handshake, InResult, Pid, UsbFunction } from "@/usb/host"
import { IRQ, NEVER, type Peripheral, type Soc } from "../soc"

const FIFOS = 4
const ENDPOINTS = 4
const CX = 0
const PLAIN_DMA = FIFOS + 1
const CX_BYTES = 64
const PDS_CTL = { RUN: 1, AWAKE: 2, WAKEUP: 4, DEVICE: 0x20 } as const
const PDS_PHY = { RUN: 1, SUPPLY: 0x40 } as const
const CTL = { WAKES: 1, INTERRUPTS: 4, RESET: 0x10, ENABLE: 0x20, HIGH: 0x40, FULL_ONLY: 0x200 } as const
const CONFIGURED = 0x80
const UNPLUG = 1
const TEST_MODES = 0x1e
const CXF = { DONE: 1, STALL: 4, CLEAR: 8, FULL: 0x10, EMPTY: 0x20 } as const
const EP = { SIZE: 0x7ff, STALL: 1 << 11, RESTART: 1 << 12, EMPTY_PACKET: 1 << 15 } as const
const DMA = { START: 1, TO_FIFO: 2, IO: 4, ABORT: 8, CLEAR: 0x10, LENGTH: 0x1ffff00 } as const
const G0 = { SETUP: 1, IN: 2, OUT: 4, END: 8, FAIL: 0x10, ABORT: 0x20 } as const
const G2 = { RESET: 1, SUSPEND: 2, RESUME: 4, SEQUENCE: 8, SENT_EMPTY: 0x20, GOT_EMPTY: 0x40, DMA_DONE: 0x80, DMA_ERROR: 0x100, IDLE: 0x200 } as const
const OTG_CHANGED = 0x300
const FIFO_RESET = 1 << 12
const ISOCHRONOUS = 1
const FRAME = 1e-3
const SUSPEND_AFTER = 3e-3
const RESET_SEEN = 2.5e-6
const RESET_SEEN_HIGH = 3.1e-3
const CHIRP = 1.4e-3
const CLOCK_START = 1.2e-3
/** After reset (FOTG210 registers, U-Boot include/usb/fotg210.h; PDS from bl616-sdk.svd). */
const INITIAL: [number, number][] = [[0x00, 0x01000010], [0x04, 1], [0xe4, (FIFOS << 5) | (ENDPOINTS << 10)], [0x110, 0x44c], [0x114, UNPLUG]]
const CHANNELS = [0x300, 0x308, 0x310, 0x318, 0x320, 0x1c8]

type Packet = { data: Uint8Array; at: number; in: boolean }
type Channel = { control: number; address: number; count: number; due: number }
type Control = { active: boolean; in: boolean; length: number; passed: number; toggle: Pid; done: boolean; stalled: boolean }

const idleControl = (): Control => ({ active: false, in: false, length: 0, passed: 0, toggle: 1, done: false, stalled: false })

/** The BL616 USB 2.0 controller as a device: Faraday's FOTG210 with a DMA channel per FIFO (Bouffalo SDK, bflb_usb_v2.c and usb_v2_reg.h). */
export class Usb implements Peripheral, UsbFunction {
  private readonly soc: Soc
  private readonly memory: (addr: number) => Bytes | null
  private readonly gated: () => boolean
  private readonly regs = new Map<number, number>()
  private readonly fifos: Packet[][] = Array.from({ length: FIFOS }, () => [])
  private readonly channels: Channel[] = CHANNELS.map(() => ({ control: 0, address: 0, count: 0, due: NEVER }))
  private readonly toggles = { in: new Uint8Array(ENDPOINTS + 1), out: new Uint8Array(ENDPOINTS + 1) }
  private readonly group = [0, 0, 0, 0]
  private pdsControl = 0x21
  private pdsPhy = 0
  private control = 0
  private address = 0
  private current = 0
  private setupPacket: Uint8Array | null = null
  private setupRead = 0
  private cx = idleControl()
  private cxData: number[] = []
  private locked = false
  private emptySent = 0
  private emptyGot = 0
  private otg = 0
  private clockAt = NEVER
  private clocked = false
  private connected = false
  private high = false
  private suspended = false
  private epoch: number | null = null
  private frozen = 0
  private lineAt = NEVER
  private lineEvent: "reset" | "chirp" | "suspend" = "suspend"
  vbus = false
  wakeHost: () => void = () => {}
  onRemoteWakeup: () => void = () => {}
  onUnsupported: (what: string) => void = () => {}

  constructor(soc: Soc, memory: (addr: number) => Bytes | null, gated: () => boolean) {
    this.soc = soc
    this.memory = memory
    this.gated = gated
    this.initialise()
  }
  reset() {
    this.pdsControl = 0x21
    this.pdsPhy = 0
    this.clocked = false
    this.clockAt = NEVER
    this.restart()
  }
  /** The controller alone, by its reset line: the PHY keeps running. */
  restart() {
    this.initialise()
    this.changed()
  }
  private initialise() {
    this.regs.clear()
    for (const [at, v] of INITIAL) this.regs.set(at, v)
    this.control = this.address = this.current = this.otg = 0
    this.clear()
  }
  private clear() {
    for (const f of this.fifos) f.length = 0
    for (const c of this.channels) Object.assign(c, { control: 0, address: 0, count: 0, due: NEVER })
    this.group.fill(0)
    this.emptySent = this.emptyGot = 0
    this.toggles.in.fill(0)
    this.toggles.out.fill(0)
    this.clearControl()
    this.locked = false
  }
  private clearControl() {
    this.setupPacket = null
    this.cx = idleControl()
    this.cxData = []
  }

  get powerControl() {
    return this.pdsControl
  }
  set powerControl(v: number) {
    const rising = v & ~this.pdsControl
    const falling = this.pdsControl & ~v
    this.pdsControl = v
    if (falling & PDS_CTL.RUN) this.initialise()
    if ((rising | falling) & PDS_CTL.DEVICE) this.otg |= OTG_CHANGED
    if (falling & PDS_CTL.DEVICE) this.onUnsupported("USB host mode")
    if (rising & PDS_CTL.WAKEUP && this.suspended && this.control & CTL.WAKES) this.onRemoteWakeup()
    this.changed()
  }
  get phyControl() {
    return this.pdsPhy
  }
  set phyControl(v: number) {
    this.pdsPhy = v
    this.changed()
  }
  private get supplied() {
    return (this.pdsPhy & PDS_PHY.SUPPLY) !== 0 && (this.pdsPhy & PDS_PHY.RUN) !== 0
  }
  /** Something the PHY, the pull-up or an endpoint depends on moved. */
  changed(wakes = true) {
    const runs = this.supplied && (this.pdsControl & PDS_CTL.AWAKE) !== 0 && !this.gated()
    if (!runs) {
      this.clocked = false
      this.clockAt = NEVER
    } else if (!this.clocked && this.clockAt === NEVER) this.clockAt = this.soc.time + CLOCK_START
    if (this.clocked && this.control & CTL.RESET) {
      this.control &= ~CTL.RESET
      this.clear()
    }
    const wants = this.supplied && (this.pdsControl & PDS_CTL.RUN) !== 0 && (this.pdsControl & PDS_CTL.DEVICE) !== 0 && (this.control & CTL.ENABLE) !== 0 && !(this.reg(0x114) & UNPLUG)
    const connected = wants && (this.connected || this.clocked)
    if (connected !== this.connected) {
      this.connected = connected
      this.high = this.suspended = false
      this.epoch = null
      this.frozen = 0
      this.lineAt = NEVER
      if (connected) this.quiet()
    }
    this.pump()
    this.update()
    if (wakes) this.wakeHost()
  }
  private quiet() {
    if (this.epoch !== null) this.frozen = this.soc.time - this.epoch
    this.epoch = null
    if (this.suspended) return
    this.lineEvent = "suspend"
    this.lineAt = this.soc.time + SUSPEND_AFTER
  }
  setVbus(on: boolean) {
    this.vbus = on
    if (!on && this.connected) this.quiet()
    this.soc.reschedule()
  }

  attached() {
    return this.connected
  }
  highSpeed() {
    return this.high
  }
  busReset(active: boolean) {
    if (active) {
      this.epoch = null
      this.lineEvent = "reset"
      this.lineAt = this.soc.time + (this.high && !this.suspended ? RESET_SEEN_HIGH : RESET_SEEN)
    } else {
      this.epoch = this.soc.time
      this.lineAt = NEVER
    }
    this.update()
  }
  busPower(state: "suspend" | "resume" | "active") {
    if (state === "suspend") this.quiet()
    else if (state === "resume") {
      this.lineAt = NEVER
      if (this.suspended) this.group[2] |= G2.RESUME
      this.suspended = false
    } else this.epoch = this.soc.time - this.frozen
    this.update()
  }
  private line() {
    this.lineAt = NEVER
    if (this.lineEvent === "suspend") {
      this.suspended = true
      this.group[2] |= G2.SUSPEND
    } else if (this.lineEvent === "chirp") this.high = true
    else {
      this.high = this.suspended = this.locked = false
      this.address = this.current = this.frozen = 0
      this.toggles.in.fill(0)
      this.toggles.out.fill(0)
      this.clearControl()
      this.group[2] |= G2.RESET
      if (!(this.control & CTL.FULL_ONLY)) {
        this.lineEvent = "chirp"
        this.lineAt = this.soc.time + CHIRP
      }
    }
  }

  private answers(addr: number) {
    return this.clocked && this.connected && addr === this.current
  }
  setup(addr: number, data: Uint8Array): Handshake {
    if (!this.answers(addr) || this.locked) return "error"
    if (this.cx.active) this.group[0] |= G0.ABORT
    this.clearControl()
    this.channels[CX].control &= ~DMA.START
    this.channels[CX].due = NEVER
    this.setupPacket = data.slice(0, 8)
    this.setupRead = 0
    this.cx.active = true
    this.cx.in = (data[0] & 0x80) !== 0
    this.cx.length = data[6] | (data[7] << 8)
    this.pump()
    this.update()
    return "ack"
  }
  private finish() {
    this.cx.active = this.cx.done = false
    this.current = this.address & 127
    this.group[0] |= G0.END
  }
  private controlIn(): InResult {
    const { cx } = this
    if (cx.stalled) return { kind: "stall" }
    if (!cx.active || this.setupPacket) return { kind: "nak" }
    if (cx.in && cx.length) {
      if (!this.cxData.length ? !cx.done : this.channels[CX].due !== NEVER) return { kind: "nak" }
      const pid = cx.toggle
      cx.toggle = (pid ^ 1) as Pid
      const data = Uint8Array.from(this.cxData.splice(0))
      cx.passed += data.length
      return { kind: "data", data, pid }
    }
    if (!cx.done || this.cxData.length) return { kind: "nak" }
    this.finish()
    return { kind: "data", data: new Uint8Array(0), pid: 1 }
  }
  private controlOut(data: Uint8Array, pid: Pid): Handshake {
    const { cx } = this
    if (cx.stalled) return "stall"
    if (!cx.active || this.setupPacket) return "nak"
    if (cx.in) {
      if (data.length) {
        this.group[0] |= G0.FAIL
        return "stall"
      }
      if (this.cxData.length) {
        this.group[0] |= G0.FAIL
        this.cxData = []
      }
      if (!cx.done) return "nak"
      this.finish()
      return "ack"
    }
    if (pid !== cx.toggle) return "ack"
    if (cx.passed >= cx.length) {
      this.group[0] |= G0.FAIL
      return "stall"
    }
    if (this.cxData.length) return "nak"
    this.cxData = [...data]
    cx.passed += data.length
    cx.toggle = (pid ^ 1) as Pid
    return "ack"
  }
  private reg(offset: number) {
    return this.regs.get(offset) ?? 0
  }
  private field(offset: number, n: number) {
    return (this.reg(offset) >>> (8 * n)) & 255
  }
  private endpoint(ep: number, out: boolean) {
    if (ep > ENDPOINTS || !(this.address & CONFIGURED)) return null
    const fifo = (this.field(0x1a0, ep - 1) >> (out ? 4 : 0)) & 15
    if (fifo >= FIFOS) return null
    const map = this.field(0x1a8, fifo)
    const config = this.field(0x1ac, fifo)
    const direction = (map >> 4) & 3
    if ((map & 15) !== ep || !(config & 0x20) || !(direction === 2 || direction === (out ? 0 : 1))) return null
    const at = (out ? 0x180 : 0x160) + 4 * (ep - 1)
    return { at, value: this.reg(at), packets: this.fifos[fifo], room: ((config >> 2) & 3) + 1, isochronous: (config & 3) === ISOCHRONOUS }
  }
  inToken(addr: number, ep: number): InResult {
    if (!this.answers(addr)) return { kind: "error" }
    const result = ep ? this.bulkIn(ep) : this.controlIn()
    if (result.kind === "data") this.pump()
    this.update()
    return result
  }
  private bulkIn(ep: number): InResult {
    const e = this.endpoint(ep, false)
    if (!e) return { kind: "error" }
    if (e.value & EP.STALL) return { kind: "stall" }
    const packet = e.packets.find((p) => p.in)
    const empty = !packet && (e.value & EP.EMPTY_PACKET) !== 0
    if (!packet && !empty && !e.isochronous) return { kind: "nak" }
    if (packet) e.packets.splice(e.packets.indexOf(packet), 1)
    if (empty) {
      this.regs.set(e.at, e.value & ~EP.EMPTY_PACKET)
      this.emptySent |= 1 << (ep - 1)
      this.group[2] |= G2.SENT_EMPTY
    }
    const pid = (e.isochronous ? 0 : this.toggles.in[ep]) as Pid
    this.toggles.in[ep] = pid ^ 1
    return { kind: "data", data: packet?.data ?? new Uint8Array(0), pid }
  }
  outToken(addr: number, ep: number, data: Uint8Array, pid: Pid): Handshake {
    if (!this.answers(addr)) return "error"
    const result = ep ? this.bulkOut(ep, data, pid) : this.controlOut(data, pid)
    this.pump()
    this.update()
    return result
  }
  private bulkOut(ep: number, data: Uint8Array, pid: Pid): Handshake {
    const e = this.endpoint(ep, true)
    if (!e) return "error"
    if (e.value & EP.STALL) return "stall"
    if (e.isochronous) {
      if (pid && this.high) {
        this.regs.set(0x158, this.reg(0x158) | (1 << (15 + ep)))
        this.group[2] |= G2.SEQUENCE
      }
      if (data.length && e.packets.length < e.room) e.packets.push({ data: data.slice(), at: 0, in: false })
      return "ack"
    }
    if (pid !== this.toggles.out[ep]) return "ack"
    if (data.length && e.packets.length >= e.room) return "nak"
    this.toggles.out[ep] = pid ^ 1
    if (data.length) e.packets.push({ data: data.slice(), at: 0, in: false })
    else {
      this.emptyGot |= 1 << (ep - 1)
      this.group[2] |= G2.GOT_EMPTY
    }
    return "ack"
  }

  private targetOf(n: number) {
    if (n !== PLAIN_DMA) return this.reg(0x330) & 1 ? n : -1
    const to = this.reg(0x1c0) & 31
    return to & 16 ? CX : to ? 32 - Math.clz32(to & -to) : -1
  }
  private sizeOf(fifo: number, out: boolean) {
    return this.reg((out ? 0x180 : 0x160) + 4 * ((this.field(0x1a8, fifo) & 15) - 1)) & EP.SIZE || (this.field(0x1ac, fifo) & 0x10 ? 1024 : 512)
  }
  /** Bytes the channel can move now, or -1 while the FIFO makes it wait. */
  private ready(target: number, c: Channel) {
    const left = (c.control & DMA.LENGTH) >>> 8
    if (!left) return 0
    if (target === CX) {
      const room = c.control & DMA.TO_FIFO ? CX_BYTES - this.cxData.length : this.setupPacket ? 8 - this.setupRead : this.cx.in ? 0 : this.cxData.length
      return room ? Math.min(left, room) : -1
    }
    const packets = this.fifos[target - 1]
    if (c.control & DMA.TO_FIFO) return packets.length <= ((this.field(0x1ac, target - 1) >> 2) & 3) ? Math.min(left, this.sizeOf(target - 1, false)) : -1
    const head = packets.find((p) => !p.in)
    return head ? Math.min(left, head.data.length - head.at) : -1
  }
  private pump() {
    if (!this.clocked) return
    this.channels.forEach((c, n) => {
      if (!(c.control & DMA.START) || c.due !== NEVER) return
      const target = this.targetOf(n)
      if (target < 0) return
      const count = this.ready(target, c)
      if (count < 0) return
      c.count = count
      c.due = this.soc.time + Math.max(1, Math.ceil(count / 4)) / this.soc.busHz
    })
  }
  private stop(n: number, error: boolean) {
    this.channels[n].control &= ~DMA.START
    if (n === PLAIN_DMA) this.group[2] |= error ? G2.DMA_ERROR : G2.DMA_DONE
    else this.group[3] |= 1 << (error ? 16 + n : n)
  }
  private take(target: number, count: number): { bytes: Uint8Array; short: boolean } {
    if (target === CX) {
      if (this.setupPacket) return { bytes: this.takeSetup(count), short: false }
      const bytes = Uint8Array.from(this.cxData.splice(0, count))
      return { bytes, short: !this.cxData.length && (this.cx.passed & (CX_BYTES - 1)) !== 0 }
    }
    const packets = this.fifos[target - 1]
    const head = packets.find((p) => !p.in)!
    const bytes = head.data.slice(head.at, head.at + count)
    head.at += count
    if (head.at < head.data.length) return { bytes, short: false }
    packets.splice(packets.indexOf(head), 1)
    return { bytes, short: head.data.length < this.sizeOf(target - 1, true) }
  }
  private takeSetup(count: number) {
    const bytes = this.setupPacket!.slice(this.setupRead, this.setupRead + count)
    this.setupRead += count
    if (this.setupRead >= 8) this.setupPacket = null
    return bytes
  }
  private move(n: number, c: Channel) {
    c.due = NEVER
    const target = this.targetOf(n)
    const count = target < 0 ? -1 : Math.min(c.count, this.ready(target, c))
    if (count < 0) return
    if (!count) return this.stop(n, false)
    const from = this.memory(c.address)
    const inFifo = (c.control & DMA.TO_FIFO) !== 0
    if (!from || from.at + count > from.bytes.length || !(inFifo || from.writable)) return this.stop(n, true)
    let short = false
    if (inFifo) {
      const data = from.bytes.slice(from.at, from.at + count)
      if (target === CX) this.cxData.push(...data)
      else this.fifos[target - 1].push({ data, at: 0, in: true })
    } else {
      const got = this.take(target, count)
      from.bytes.set(got.bytes, from.at)
      short = got.short
    }
    c.address = (c.address + count) >>> 0
    c.control = (c.control & ~DMA.LENGTH) | ((((c.control & DMA.LENGTH) >>> 8) - count) << 8)
    if (short || !(c.control & DMA.LENGTH)) this.stop(n, false)
  }

  get expiry() {
    let at = Math.min(this.lineAt, this.clockAt)
    for (const c of this.channels) if (c.due < at) at = c.due
    return at
  }
  expire() {
    const now = this.soc.time
    const started = this.clockAt <= now
    if (started) {
      this.clockAt = NEVER
      this.clocked = true
    }
    if (this.lineAt <= now) this.line()
    const moved = this.channels.filter((c) => c.due <= now)
    for (const c of moved) this.move(this.channels.indexOf(c), c)
    this.changed(started || moved.length > 0)
  }

  private source(n: number) {
    const own = this.group[n]
    if (n === 0) {
      const { cx } = this
      const waits = cx.active && !this.setupPacket && !cx.stalled
      return own | (this.setupPacket ? G0.SETUP : 0) | (waits && cx.in && cx.length && !cx.done && !this.cxData.length ? G0.IN : 0) | (waits && !cx.in && this.cxData.length ? G0.OUT : 0)
    }
    if (n !== 1) return own
    let v = 0
    for (let f = 0; f < FIFOS; f++) {
      const config = this.field(0x1ac, f)
      if (!(config & 0x20)) continue
      const head = this.fifos[f].find((p) => !p.in)
      if (head) v |= (head.data.length < this.sizeOf(f, true) ? 3 : 1) << (2 * f)
      if (((this.field(0x1a8, f) >> 4) & 3) % 3 && this.fifos[f].length <= ((config >> 2) & 3)) v |= 1 << (16 + f)
    }
    return v
  }
  private get groups() {
    let v = 0
    for (let n = 0; n < 4; n++) if (this.source(n) & ~this.reg(n === 3 ? 0x32c : 0x134 + 4 * n)) v |= 1 << n
    return v
  }
  private get global() {
    return (this.control & CTL.INTERRUPTS && this.groups & ~this.reg(0x130) ? 1 : 0) | (this.otg & this.reg(0x88) ? 2 : 0)
  }
  private update() {
    this.soc.interrupt(IRQ.USB, (this.global & ~this.reg(0xc4)) !== 0)
    this.soc.reschedule()
  }
  private get frame() {
    const micro = Math.floor((this.epoch === null ? this.frozen : this.soc.time - this.epoch) / (FRAME / 8) + 1e-6)
    return ((micro >> 3) & 0x7ff) | (this.high ? (micro & 7) << 11 : 0)
  }
  private get fifoStatus() {
    const held = this.cxData.length
    return (this.cx.stalled ? CXF.STALL : 0) | (held >= CX_BYTES ? CXF.FULL : 0) | (held ? 0 : CXF.EMPTY) | (held << 24) | this.fifos.reduce((v, f, n) => (f.length ? v : v | (1 << (8 + n))), 0)
  }
  /** The CX FIFO's data port: a word of the SETUP packet or of what came after it. */
  private port() {
    if (!(this.reg(0x1c0) & 16)) return 0
    const bytes = this.setupPacket ? [...this.takeSetup(4)] : this.cx.in ? [] : this.cxData.splice(0, 4)
    this.changed()
    return bytes.reduce((v, b, n) => v | (b << (8 * n)), 0)
  }
  read(offset: number) {
    const channel = CHANNELS.indexOf(offset & ~4)
    if (channel >= 0) return offset & 4 ? this.channels[channel].address | 0 : this.channels[channel].control
    switch (offset) {
      case 0x80: {
        const device = this.pdsControl & PDS_CTL.DEVICE
        return (this.reg(offset) & 0xffff) | (7 << 17) | (device ? 3 << 20 : 0) | (this.high ? 2 << 22 : 0)
      }
      case 0x84: return this.otg
      case 0xc0: return this.global
      case 0x100: return this.control | (this.high ? CTL.HIGH : 0)
      case 0x104: return this.address
      case 0x10c: return this.frame
      case 0x120: return this.fifoStatus
      case 0x140: return this.groups
      case 0x144: case 0x148: case 0x14c: return this.source((offset - 0x144) >> 2)
      case 0x150: return this.emptyGot
      case 0x154: return this.emptySent
      case 0x1b0: case 0x1b4: case 0x1b8: case 0x1bc: {
        const head = this.fifos[(offset - 0x1b0) >> 2].find((p) => !p.in)
        return head ? head.data.length - head.at : 0
      }
      case 0x1d0: return this.port()
      case 0x328: return this.group[3]
    }
    return this.reg(offset)
  }
  private start(n: number, v: number) {
    const c = this.channels[n]
    if (n === PLAIN_DMA && v & DMA.ABORT) {
      if (v & DMA.CLEAR) this.flush(this.targetOf(n))
      v &= ~(DMA.START | DMA.ABORT | DMA.CLEAR)
    }
    if (v & DMA.IO && v & DMA.START) this.onUnsupported("USB DMA between peripherals")
    c.control = v
    c.due = NEVER
  }
  private flush(target: number) {
    if (target < 0) return
    if (target === CX) this.cxData = []
    else this.fifos[target - 1].length = 0
    const c = this.channels[target]
    c.control &= ~DMA.START
    c.due = NEVER
  }
  private writeControlFifo(v: number) {
    const { cx } = this
    if (v & CXF.CLEAR) this.flush(CX)
    if (v & CXF.STALL && cx.active) {
      cx.stalled = true
      this.locked = !cx.in
    }
    if (!(v & CXF.DONE) || !(cx.active || cx.stalled)) return
    if (cx.stalled) {
      cx.active = this.locked = false
      this.current = this.address & 127
    } else cx.done = true
  }
  write(offset: number, v: number) {
    if (!(this.pdsControl & PDS_CTL.RUN)) return
    const channel = CHANNELS.indexOf(offset & ~4)
    if (channel >= 0) {
      if (offset & 4) this.channels[channel].address = v >>> 0
      else this.start(channel, v)
      return this.changed(false)
    }
    switch (offset) {
      case 0x10:
        this.regs.set(offset, v & ~2)
        if (v & 1) this.onUnsupported("USB host mode")
        break
      case 0x84: this.otg &= ~v; break
      case 0x100: this.control = v & ~CTL.HIGH; break
      case 0x104:
        this.address = v & 0xff
        if (!this.cx.active) this.current = v & 127
        break
      case 0x108:
        if (v & 1) for (let t = CX; t <= FIFOS; t++) this.flush(t)
        if (v & 0x32) this.onUnsupported("USB test modes")
        this.regs.set(offset, v & ~1)
        break
      case 0x114:
        if (v & TEST_MODES) this.onUnsupported("USB test modes")
        this.regs.set(offset, v)
        break
      case 0x120: this.writeControlFifo(v); break
      case 0x13c:
        if (!(v & G2.IDLE)) this.onUnsupported("the USB idle interrupt")
        this.regs.set(offset, v)
        break
      case 0x144: case 0x14c: this.group[(offset - 0x144) >> 2] &= ~v; break
      case 0x150: this.emptyGot &= ~v; break
      case 0x154: this.emptySent &= ~v; break
      case 0x158: this.regs.set(offset, this.reg(offset) & ~v); break
      case 0x160: case 0x164: case 0x168: case 0x16c: case 0x180: case 0x184: case 0x188: case 0x18c: {
        const ep = ((offset & 15) >> 2) + 1
        if (v & EP.RESTART) this.toggles[offset & 0x80 ? "out" : "in"][ep] = 0
        if (!(offset & 0x80) && ((v >> 13) & 3) > 1) this.onUnsupported("high-bandwidth isochronous USB endpoints")
        this.regs.set(offset, v)
        break
      }
      case 0x1b0: case 0x1b4: case 0x1b8: case 0x1bc:
        if (v & FIFO_RESET) this.flush(((offset - 0x1b0) >> 2) + 1)
        break
      case 0x328: this.group[3] &= ~v; break
      case 0xc0: case 0x10c: case 0x140: case 0x148: break
      default: this.regs.set(offset, v)
    }
    this.changed(offset >= 0x100 && offset < 0x1c0 && (offset < 0x124 || offset >= 0x160))
  }
}
