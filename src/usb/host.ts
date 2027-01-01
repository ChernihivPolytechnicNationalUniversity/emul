/**
 * The PC's end of a board's USB cable: a high-speed root port, its host controller and the
 * drivers a desktop OS binds — enumeration, CDC ACM (a COM port / ttyACM) and HID.
 *
 * Transaction level, not bit level: each SETUP/IN/OUT is one call on the device's `UsbFunction`
 * at the time the bus would carry it, taking as long as its bytes do at 12 or 480 Mbit/s; the device
 * answers with data or a handshake (ACK, NAK, STALL, or nothing — a CRC error or no response).
 * Everything the host does is a coroutine (a generator yielding the transactions it wants), so
 * a run is deterministic and synchronous with the core's cycles: the device peripheral asks for
 * `due()` and calls `run(now)` when the time comes, as a timer would.
 *
 * Timings are the USB 2.0 spec's and Linux's (drivers/usb/core/hub.c, message.c): attach
 * debounce 100 ms (TATTDB), root-port reset 50 ms (TDRSTR) then 10 ms recovery (TRSTRCY), the
 * "new scheme" (GET_DESCRIPTOR(Device, 64) at address 0, a second reset, SET_ADDRESS, 2 ms,
 * the full descriptor), control transfers given up after 5 s (USB_CTRL_GET_TIMEOUT), three
 * tries of a transaction that gets no handshake before -EPROTO (xHCI's CErr = 3). Errors are
 * reported in Linux's words, with what Windows' Device Manager would say next to them.
 *
 * A NAK parks the pipe until the device changes something (`wake`), not a retry every few µs as
 * a real controller does: the device can only become ready through a register write, so the
 * outcome is the same and the core is not stopped thousands of times per millisecond.
 */
import {
  CDC_REQ,
  CLASS,
  DESC,
  describeSetup,
  getDescriptor,
  hidReportLength,
  HID_REQ,
  lineCodingBytes,
  parseConfig,
  parseDevice,
  parseLangIds,
  parseString,
  REQ,
  setupBytes,
  transferType,
  type ConfigDescriptor,
  type DeviceDescriptor,
  type EndpointDescriptor,
  type LineCoding,
  type Setup,
} from "./descriptors"
import { hidKindOf, parseHidReport, type HidLayout } from "./hid-report"

export type Pid = 0 | 1
export type Handshake = "ack" | "nak" | "stall" | "error"
export type InResult = { kind: "data"; data: Uint8Array; pid: Pid } | { kind: "nak" } | { kind: "stall" } | { kind: "error" }

/** The device end, as the host's transactions reach it. Addresses and endpoints that are not its own get no answer ("error"). */
export interface UsbFunction {
  /** D+ pulled up: a full-speed device is on the cable. */
  attached(): boolean
  /** SE0 on the bus: a reset starts (true) or ends (false). */
  busReset(active: boolean): void
  setup(addr: number, data: Uint8Array): Handshake
  inToken(addr: number, ep: number): InResult
  outToken(addr: number, ep: number, data: Uint8Array, pid: Pid): Handshake
  /** The device chirped during the reset that just ended and runs at 480 Mbit/s. */
  highSpeed?(): boolean
  /** The host stops its SOFs, drives resume signalling, or sends SOFs again. Devices without it are never suspended. */
  busPower?(state: "suspend" | "resume" | "active"): void
}

export type CdcFunction = { kind: "cdc"; fn: number; comm: number; data: number; name: string; in: EndpointDescriptor; out: EndpointDescriptor; notify: EndpointDescriptor | null }
/** `layout`: the report descriptor as the OS's HID parser reads it (null until it was read, or when the device refused it). */
export type HidFunction = { kind: "hid"; fn: number; iface: number; name: string; usage: string; in: EndpointDescriptor; out: EndpointDescriptor | null; reportLength: number; layout: HidLayout | null }
export type OtherFunction = { kind: "other"; fn: number; iface: number; name: string; class: number }
export type UsbFunctionInfo = CdcFunction | HidFunction | OtherFunction

export type UsbDeviceInfo = {
  address: number
  speed?: "full" | "high"
  vid: number
  pid: number
  bcdDevice: number
  bcdUSB: number
  maxPacket0: number
  manufacturer: string | null
  product: string | null
  serial: string | null
  configuration: number
  powerMa: number
  selfPowered: boolean
  functions: UsbFunctionInfo[]
  warnings: string[]
}

export type UsbEvent =
  | { kind: "attached"; time: number }
  | { kind: "detached"; time: number }
  | { kind: "enumerated"; time: number; device: UsbDeviceInfo }
  /** Enumeration gave up: `linux` is the kernel's line, `windows` what Device Manager shows. */
  | { kind: "failed"; time: number; linux: string; windows: string }
  | { kind: "cdc"; time: number; fn: number; data: Uint8Array }
  /** A SERIAL_STATE notification (PSTN §6.5.4): DCD bit 0, DSR 1, break 2, ring 3, framing 4, parity 5, overrun 6. */
  | { kind: "cdc-state"; time: number; fn: number; state: number }
  /** A class request the device refused or did not answer (the port still works, as on a PC). */
  | { kind: "cdc-error"; time: number; fn: number; what: string }
  | { kind: "hid"; time: number; fn: number; report: Uint8Array }
  /** A line of the host's log (the kernel's messages and each control transfer, as usbmon would show them). */
  | { kind: "log"; time: number; text: string }

export type UsbCommand =
  | { kind: "vbus"; on: boolean }
  /** Puts the port to sleep, or wakes it. */
  | { kind: "suspend"; on: boolean }
  | { kind: "cdc-open"; fn: number; dtr: boolean; rts: boolean; coding: LineCoding }
  | { kind: "cdc-close"; fn: number }
  | { kind: "cdc-lines"; fn: number; dtr: boolean; rts: boolean }
  | { kind: "cdc-coding"; fn: number; coding: LineCoding }
  | { kind: "cdc-write"; fn: number; data: Uint8Array }
  | { kind: "cdc-break"; fn: number; ms: number }
  | { kind: "hid-output"; fn: number; report: Uint8Array }

export type UsbHostState = "unpowered" | "detached" | "enumerating" | "configured" | "failed"

const FS_BIT_S = 1 / 12e6
const HS_BIT_S = 1 / 480e6
/** Sync, PID, address/endpoint, CRCs, EOPs, the handshake and the inter-packet gaps of one transaction, in bytes on the wire. */
const TRANSACTION_OVERHEAD_BYTES = 16
/** The same for a high-speed bulk transaction (USB 2.0 §5.8.4, table 5-10). */
const HS_OVERHEAD_BYTES = 55
/** Bit stuffing: at worst one bit in seven; data is rarely worst case. */
const STUFFING = 1.08
/** The device's turnaround after it changed something: the next token reaches it this much later. */
const TURNAROUND_S = 2e-6
const FRAME_S = 1e-3
const MICROFRAME_S = FRAME_S / 8
const ATTACH_DEBOUNCE_S = 0.1
const ROOT_RESET_S = 0.05
const RESET_RECOVERY_S = 0.01
const SET_ADDRESS_RECOVERY_S = 0.002
/** Resume signalling and what the device then has to recover (USB 2.0 §7.1.7.7, TDRSMDN and TRSMRCY). */
const RESUME_S = 0.02
const RESUME_RECOVERY_S = 0.01
const CONTROL_TIMEOUT_S = 5
const TRANSACTION_TRIES = 3
const ENUMERATION_TRIES = 3
/** What the bus can take of a frame or microframe, before the end-of-frame guard. */
const FRAME_BUDGET = 0.9
const TRANSCRIPT_LINES = 4000
const HOST_LANGID = 0x0409

type Tx =
  | { t: "setup"; addr: number; data: Uint8Array }
  | { t: "in"; addr: number; ep: number }
  | { t: "out"; addr: number; ep: number; data: Uint8Array; pid: Pid }
  /** SE0 on the bus for `seconds`: the device sees a reset start now and end then; nothing else goes meanwhile. */
  | { t: "reset"; seconds: number }
  | { t: "resetEnd" }
  | { t: "wait"; seconds: number }
  /** Until the device changes something, or `until` (absolute time). */
  | { t: "park"; until: number }

type TxResult = InResult | { kind: Handshake } | { kind: "ok" }
type Co<T> = Generator<Tx, T, TxResult & { time: number }>

type Task = { name: string; gen: Co<unknown>; next: Tx | null; due: number; parked: boolean; prio: number }

type ControlResult = { ok: true; data: Uint8Array } | { ok: false; errno: number; why: string }

const ERRNO = { EPIPE: -32, EPROTO: -71, ETIMEDOUT: -110, EOVERFLOW: -75 } as const

/** One CDC ACM function as the driver keeps it. */
type CdcPort = { info: CdcFunction; open: boolean; dtr: boolean; rts: boolean; coding: LineCoding; tx: Uint8Array[]; inToggle: Pid; outToggle: Pid; notifyToggle: Pid; reader: Task | null; writer: Task | null; notifier: Task | null }
type HidPort = { info: HidFunction; toggle: Pid; outToggle: Pid; reader: Task | null }

export class UsbHost {
  readonly events: UsbEvent[] = []
  /** What went over the cable, usbmon-style, newest last (bounded). */
  readonly transcript: string[] = []
  state: UsbHostState = "unpowered"
  device: UsbDeviceInfo | null = null
  /** Why the last enumeration failed, while it stays failed. */
  failure: { linux: string; windows: string } | null = null
  /** When the port started sending SOFs (frame 0), or null while it does not (no device, reset, suspended). */
  sofEpoch: number | null = null
  high = false
  suspended = false
  /** Called when `due()` may have moved earlier (a command, a wake-up): the owner reschedules. */
  onSchedule: () => void = () => {}

  private readonly dev: UsbFunction
  private vbus = false
  private tasks: Task[] = []
  private busFree = 0
  private frameUsed = { frame: -1, seconds: 0 }
  private lastTime = 0
  private wasAttached = false
  private nextAddress = 1
  private address = 0
  private cdc = new Map<number, CdcPort>()
  private hid = new Map<number, HidPort>()
  /** Commands that arrived before the device was configured, per function (a port opened while it enumerates). */
  private readonly early: UsbCommand[] = []
  /** Control requests the drivers queued, done one at a time on the default pipe. */
  private readonly controlQueue: { setup: Setup | null; data?: Uint8Array; done: (r: ControlResult) => void }[] = []
  private controlTask: Task | null = null
  private wakeable = false
  private sofs = 0

  constructor(dev: UsbFunction) {
    this.dev = dev
  }

  get powered() {
    return this.vbus
  }

  // --- the owner's side ----------------------------------------------------------------------

  /** Time of the next thing the host does on the bus, or Infinity. */
  due(): number {
    let next = Infinity
    for (const t of this.tasks) {
      if (!t.next) continue
      const at = onBus(t.next) ? Math.max(t.due, this.busFree) : t.due
      if (at < next) next = at
    }
    return next
  }

  /** The device changed its endpoints or its pull-up: parked pipes try again, a new attach starts enumeration. */
  wake(now: number) {
    this.rebase(now)
    this.checkLine(now)
    let any = false
    for (const t of this.tasks)
      if (t.parked) {
        t.parked = false
        t.due = Math.min(t.due, now + TURNAROUND_S)
        any = true
      }
    if (any) this.onSchedule()
  }

  /** The core's clock went back to zero (a power-on reset of the board): the host's own timeline follows. */
  private rebase(now: number) {
    if (now >= this.lastTime - 1e-9) {
      this.lastTime = Math.max(this.lastTime, now)
      return
    }
    const shift = now - this.lastTime
    for (const t of this.tasks) t.due = Math.max(now, t.due + shift)
    this.busFree = Math.max(now, this.busFree + shift)
    if (this.sofEpoch !== null) this.sofEpoch += shift
    this.lastTime = now
  }

  /** Do everything due up to `now`. */
  run(now: number) {
    this.rebase(now)
    this.checkLine(now)
    for (let guard = 0; guard < 100000; guard++) {
      let pick: Task | null = null
      let at = Infinity
      for (const t of this.tasks) {
        if (!t.next) continue
        const start = onBus(t.next) ? Math.max(t.due, this.busFree) : t.due
        if (start < at || (start === at && pick && t.prio < pick.prio)) {
          pick = t
          at = start
        }
      }
      if (!pick || at > now + 1e-12) break
      this.step(pick, at)
      this.lastTime = Math.max(this.lastTime, at)
      // A transaction may have dropped the pull-up (the firmware reset itself): see it before the next.
      this.checkLine(at)
    }
  }

  command(cmd: UsbCommand, now: number) {
    this.rebase(now)
    if (cmd.kind === "vbus") {
      if (cmd.on === this.vbus) return
      this.vbus = cmd.on
      if (!cmd.on) {
        this.detach(now, "VBUS off")
        this.state = "unpowered"
      } else {
        this.state = "detached"
        this.checkLine(now)
      }
      this.onSchedule()
      return
    }
    if (this.state !== "configured") {
      // A port the user opens while the device enumerates opens once it is there, as a program waiting on /dev/ttyACM0.
      this.early.push(cmd)
      return
    }
    this.apply(cmd, now)
    this.onSchedule()
  }

  /** Frame number the device would read in its SOF counter now (11 bits on the wire). */
  frame(now: number): number | null {
    return this.sofEpoch === null ? null : Math.floor((now - this.sofEpoch) / FRAME_S) & 0x7ff
  }

  // --- scheduling ----------------------------------------------------------------------------

  private spawn(name: string, gen: Co<unknown>, at: number, prio: number): Task {
    const task: Task = { name, gen, next: null, due: at, parked: false, prio }
    const first = gen.next({ kind: "ok", time: at } as TxResult & { time: number })
    if (first.done) return task
    task.next = first.value
    this.prepare(task, at)
    this.tasks.push(task)
    return task
  }

  private kill(task: Task | null) {
    if (!task) return
    task.next = null
    this.tasks = this.tasks.filter((t) => t !== task)
  }

  private prepare(task: Task, at: number) {
    const tx = task.next!
    task.parked = false
    if (tx.t === "wait") task.due = at + tx.seconds
    else if (tx.t === "park") {
      task.parked = true
      task.due = tx.until
    } else task.due = at
  }

  private step(task: Task, at: number) {
    const tx = task.next!
    let result: TxResult
    if (tx.t === "wait" || tx.t === "park") result = { kind: "ok" }
    else if (tx.t === "reset") {
      // SE0 from now on: the SOFs stop, the bus is the reset's until it ends.
      this.sofEpoch = null
      if (this.vbus && this.dev.attached()) this.dev.busReset(true)
      this.busFree = Infinity
      task.next = { t: "resetEnd" }
      task.due = at + tx.seconds
      return
    } else if (tx.t === "resetEnd") {
      if (this.vbus && this.dev.attached()) this.dev.busReset(false)
      this.busFree = at
      this.sofEpoch = at
      this.high = this.dev.highSpeed?.() ?? false
      result = { kind: "ok" }
    } else {
      const seconds = this.duration(tx)
      at = this.fitFrame(at, seconds)
      result = this.execute(tx, at)
      this.busFree = at + (this.high && tx.t === "in" ? highSpeedSeconds(result.kind === "data" ? result.data.length : 0) : seconds)
    }
    this.lastTime = Math.max(this.lastTime, at)
    const r = task.gen.next({ ...result, time: at } as TxResult & { time: number })
    if (r.done || !task.next) {
      this.tasks = this.tasks.filter((t) => t !== task)
      task.next = null
      return
    }
    task.next = r.value
    this.prepare(task, at)
  }

  private duration(tx: Tx): number {
    const bytes = tx.t === "setup" ? 8 : tx.t === "out" ? tx.data.length : this.high ? 512 : 64
    if (this.high) return highSpeedSeconds(bytes)
    return (bytes + TRANSACTION_OVERHEAD_BYTES) * 8 * STUFFING * FS_BIT_S
  }

  /** A transaction does not cross the end of a frame: one that would not fit waits for the next SOF. */
  private fitFrame(at: number, seconds: number): number {
    const period = this.high ? MICROFRAME_S : FRAME_S
    const budget = FRAME_BUDGET * period
    if (this.sofEpoch === null || seconds >= period) return at
    const frame = Math.floor((at - this.sofEpoch) / period)
    const into = at - this.sofEpoch - frame * period
    if (this.frameUsed.frame !== frame) this.frameUsed = { frame, seconds: 0 }
    if (into + seconds > budget || this.frameUsed.seconds + seconds > budget) {
      const start = this.sofEpoch + (frame + 1) * period + (this.high ? 2e-7 : 3e-6)
      this.frameUsed = { frame: frame + 1, seconds }
      return start
    }
    this.frameUsed.seconds += seconds
    return at
  }

  private execute(tx: Tx, _at: number): TxResult {
    const dev = this.dev
    if (!this.vbus || !dev.attached()) return { kind: "error" }
    switch (tx.t) {
      case "setup":
        return { kind: dev.setup(tx.addr, tx.data) }
      case "in":
        return dev.inToken(tx.addr, tx.ep)
      case "out":
        return { kind: dev.outToken(tx.addr, tx.ep, tx.data, tx.pid) }
    }
    return { kind: "ok" }
  }

  // --- attach and detach ---------------------------------------------------------------------

  private checkLine(now: number) {
    const up = this.vbus && this.dev.attached()
    if (up === this.wasAttached) return
    this.wasAttached = up
    if (up) {
      this.state = "enumerating"
      this.failure = null
      this.log(now, "port 1: full-speed device connected (D+ pulled up)")
      this.events.push({ kind: "attached", time: now })
      this.spawn("enumerate", this.enumerate(), now, 0)
    } else this.detach(now, "D+ released")
    this.onSchedule()
  }

  private detach(now: number, why: string) {
    const had = this.state === "configured" || this.state === "enumerating" || this.state === "failed"
    for (const t of this.tasks) t.next = null
    this.tasks = []
    this.controlTask = null
    for (const q of this.controlQueue.splice(0)) q.done({ ok: false, errno: -19, why: "device gone" })
    this.cdc.clear()
    this.hid.clear()
    this.sofEpoch = null
    this.high = this.suspended = this.wakeable = false
    if (this.busFree === Infinity) this.busFree = now
    this.wasAttached = false
    this.address = 0
    this.early.length = 0
    if (had) {
      this.log(now, `port 1: device disconnected (${why})`)
      this.events.push({ kind: "detached", time: now })
    }
    this.device = null
    this.state = this.vbus ? "detached" : "unpowered"
  }

  private log(time: number, text: string) {
    this.transcript.push(`${(time * 1000).toFixed(3).padStart(10)} ms  ${text}`)
    this.events.push({ kind: "log", time, text })
    if (this.transcript.length > TRANSCRIPT_LINES) this.transcript.splice(0, this.transcript.length - TRANSCRIPT_LINES)
  }

  // --- transfers -----------------------------------------------------------------------------

  /** A control transfer on the default pipe (§8.5.3): SETUP, data stage, status stage. */
  private *control(addr: number, setup: Setup, out?: Uint8Array, mps = 64): Co<ControlResult> {
    let r: TxResult & { time: number }
    let deadline = Infinity
    const name = describeSetup(setup)
    const fail = (errno: number, why: string): ControlResult => {
      this.log(r.time, `  ${name} → ${errno} (${why})`)
      return { ok: false, errno, why }
    }
    // SETUP: the device always takes it when it is there; no answer three times is -EPROTO.
    let tries = 0
    for (;;) {
      r = yield { t: "setup", addr, data: setupBytes(setup) }
      if (deadline === Infinity) deadline = r.time + CONTROL_TIMEOUT_S
      if (r.kind === "ack") break
      if (++tries >= TRANSACTION_TRIES) return fail(ERRNO.EPROTO, "no handshake to SETUP")
    }
    const dataIn = (setup.bmRequestType & 0x80) !== 0
    const got: number[] = []
    let toggle: Pid = 1
    if (setup.wLength > 0 && dataIn) {
      tries = 0
      for (;;) {
        r = yield { t: "in", addr, ep: 0 }
        if (r.kind === "nak") {
          if (r.time >= deadline) return fail(ERRNO.ETIMEDOUT, "the device NAKed for 5 s")
          r = yield { t: "park", until: deadline }
          continue
        }
        if (r.kind === "stall") return fail(ERRNO.EPIPE, "STALL")
        if (r.kind !== "data") {
          if (++tries >= TRANSACTION_TRIES) return fail(ERRNO.EPROTO, "no answer to IN")
          continue
        }
        tries = 0
        // A DATA PID other than expected: the host's ACK was lost and the device sent it again.
        if (r.pid !== toggle) continue
        toggle = (toggle ^ 1) as Pid
        for (const b of r.data) got.push(b)
        if (got.length > setup.wLength) return fail(ERRNO.EOVERFLOW, `babble: ${got.length} bytes for ${setup.wLength}`)
        if (r.data.length < mps || got.length >= setup.wLength) break
      }
    } else if (setup.wLength > 0 && out) {
      for (let at = 0; at < out.length || (at === 0 && out.length === 0); at += mps) {
        const chunk = out.subarray(at, Math.min(out.length, at + mps))
        tries = 0
        for (;;) {
          r = yield { t: "out", addr, ep: 0, data: chunk, pid: toggle }
          if (r.kind === "ack") break
          if (r.kind === "nak") {
            if (r.time >= deadline) return fail(ERRNO.ETIMEDOUT, "the device NAKed for 5 s")
            r = yield { t: "park", until: deadline }
            continue
          }
          if (r.kind === "stall") return fail(ERRNO.EPIPE, "STALL")
          if (++tries >= TRANSACTION_TRIES) return fail(ERRNO.EPROTO, "no handshake to OUT")
        }
        toggle = (toggle ^ 1) as Pid
        if (out.length === 0) break
      }
    }
    // Status stage: a zero-length packet the other way, always DATA1.
    tries = 0
    for (;;) {
      if (dataIn && setup.wLength > 0) r = yield { t: "out", addr, ep: 0, data: new Uint8Array(0), pid: 1 }
      else r = yield { t: "in", addr, ep: 0 }
      if (r.kind === "ack" || (r.kind === "data" && r.data.length === 0)) break
      if (r.kind === "data") return fail(ERRNO.EPROTO, `${r.data.length} bytes in the status stage`)
      if (r.kind === "nak") {
        if (r.time >= deadline) return fail(ERRNO.ETIMEDOUT, "the device NAKed the status stage for 5 s")
        r = yield { t: "park", until: deadline }
        continue
      }
      if (r.kind === "stall") return fail(ERRNO.EPIPE, "STALL in the status stage")
      if (++tries >= TRANSACTION_TRIES) return fail(ERRNO.EPROTO, "no answer in the status stage")
    }
    const data = Uint8Array.from(got)
    this.log(r.time, `  ${name} → ${dataIn ? `${data.length} B ${hexBytes(data)}` : "ok"}`)
    return { ok: true, data }
  }

  // --- enumeration ---------------------------------------------------------------------------

  private *enumerate(): Co<void> {
    yield { t: "wait", seconds: ATTACH_DEBOUNCE_S }
    let failure: { linux: string; windows: string } | null = null
    let dd: DeviceDescriptor | null = null
    let addr = 0
    for (let attempt = 0; attempt < ENUMERATION_TRIES && !dd; attempt++) {
      yield { t: "reset", seconds: ROOT_RESET_S }
      this.log(this.lastTime, `port 1: reset done, ${this.speed} speed`)
      yield { t: "wait", seconds: RESET_RECOVERY_S }
      // Full speed: ep0's max packet is taken as 64 until the descriptor says (hub.c, "new scheme").
      const first = yield* this.control(0, getDescriptor(DESC.DEVICE, 0, 64), undefined, 64)
      if (!first.ok) {
        failure = { linux: `device descriptor read/64, error ${first.errno}`, windows: "Unknown USB Device (Device Descriptor Request Failed) — Code 43" }
        this.log(this.lastTime, `usb 1-1: ${failure.linux}`)
        continue
      }
      const mps = first.data[7]
      if (first.data.length < 8 || ![8, 16, 32, 64].includes(mps)) {
        failure = { linux: first.data.length < 8 ? `device descriptor read/64, error ${ERRNO.EPROTO} (${first.data.length} bytes)` : `Invalid ep0 maxpacket: ${mps}`, windows: "Unknown USB Device (Device Descriptor Request Failed) — Code 43" }
        this.log(this.lastTime, `usb 1-1: ${failure.linux}`)
        continue
      }
      yield { t: "reset", seconds: ROOT_RESET_S }
      yield { t: "wait", seconds: RESET_RECOVERY_S }
      const a = this.nextAddress
      this.nextAddress = (this.nextAddress % 127) + 1
      const set = yield* this.control(0, { bmRequestType: 0, bRequest: REQ.SET_ADDRESS, wValue: a, wIndex: 0, wLength: 0 }, undefined, mps)
      if (!set.ok) {
        failure = { linux: `device not accepting address ${a}, error ${set.errno}`, windows: "Unknown USB Device (Set Address Failed) — Code 43" }
        this.log(this.lastTime, `usb 1-1: ${failure.linux}`)
        continue
      }
      yield { t: "wait", seconds: SET_ADDRESS_RECOVERY_S }
      const full = yield* this.control(a, getDescriptor(DESC.DEVICE, 0, 18), undefined, mps)
      const parsed = full.ok ? parseDevice(full.data) : null
      if (!full.ok || typeof parsed === "string" || !parsed || full.data.length < 18) {
        failure = { linux: `device descriptor read/all, error ${full.ok ? ERRNO.EPROTO : full.errno}`, windows: "Unknown USB Device (Device Descriptor Request Failed) — Code 43" }
        this.log(this.lastTime, `usb 1-1: ${failure.linux}`)
        continue
      }
      dd = parsed
      addr = a
    }
    if (!dd) return this.giveUp(this.lastTime, failure ?? { linux: "unable to enumerate USB device", windows: "Unknown USB Device — Code 43" })
    this.address = addr
    const mps = dd.bMaxPacketSize0
    this.log(this.lastTime, `usb 1-1: new ${this.speed}-speed USB device number ${addr}, idVendor=${hex4(dd.idVendor)}, idProduct=${hex4(dd.idProduct)}, bcdDevice=${(dd.bcdDevice >> 8).toString(16)}.${(dd.bcdDevice & 0xff).toString(16).padStart(2, "0")}`)

    const head = yield* this.control(addr, getDescriptor(DESC.CONFIGURATION, 0, 9), undefined, mps)
    const total = head.ok && head.data.length >= 4 ? head.data[2] | (head.data[3] << 8) : 0
    if (!head.ok || total < 9) return this.giveUp(this.lastTime, { linux: `can't read configurations, error ${head.ok ? ERRNO.EPROTO : head.errno}`, windows: "Unknown USB Device (Configuration Descriptor Request Failed) — Code 43" })
    const whole = yield* this.control(addr, getDescriptor(DESC.CONFIGURATION, 0, total), undefined, mps)
    if (!whole.ok) return this.giveUp(this.lastTime, { linux: `unable to read config index 0 descriptor/all, error ${whole.errno}`, windows: "Unknown USB Device (Configuration Descriptor Request Failed) — Code 43" })
    const cfg = parseConfig(whole.data)
    if (typeof cfg === "string") return this.giveUp(this.lastTime, { linux: `config index 0 descriptor: ${cfg}`, windows: "Unknown USB Device (Invalid Configuration Descriptor) — Code 43" })

    // Strings: the language list, then the three the device names, in US English; a failure costs only the name.
    const strings = { manufacturer: null as string | null, product: null as string | null, serial: null as string | null }
    let lang = HOST_LANGID
    if (dd.iManufacturer || dd.iProduct || dd.iSerialNumber) {
      const langs = yield* this.control(addr, getDescriptor(DESC.STRING, 0, 255), undefined, mps)
      const ids = langs.ok ? parseLangIds(langs.data) : []
      if (ids.length && !ids.includes(HOST_LANGID)) lang = ids[0]
      for (const [key, index] of [["product", dd.iProduct], ["manufacturer", dd.iManufacturer], ["serial", dd.iSerialNumber]] as const) {
        if (!index) continue
        const s = yield* this.control(addr, getDescriptor(DESC.STRING, index, 255, lang), undefined, mps)
        if (s.ok) strings[key] = parseString(s.data)
      }
    }
    // A USB 2.0 device at full speed is asked whether it could run at high speed; a full-speed-only one STALLs.
    if (dd.bcdUSB >= 0x0200 && !this.high) yield* this.control(addr, getDescriptor(DESC.DEVICE_QUALIFIER, 0, 10), undefined, mps)
    if (cfg.maxPowerMa > 500) return this.giveUp(this.lastTime, { linux: `rejected 1 configuration due to insufficient available bus power (${cfg.maxPowerMa} mA)`, windows: "Power surge on the USB port" })
    const sc = yield* this.control(addr, { bmRequestType: 0, bRequest: REQ.SET_CONFIGURATION, wValue: cfg.bConfigurationValue, wIndex: 0, wLength: 0 }, undefined, mps)
    if (!sc.ok) return this.giveUp(this.lastTime, { linux: `can't set config #${cfg.bConfigurationValue}, error ${sc.errno}`, windows: "Unknown USB Device (Set Configuration Failed) — Code 10" })

    const functions = this.bind(cfg, strings.product)
    if (this.high)
      for (const e of cfg.interfaces.flatMap((i) => i.endpoints))
        if (transferType(e) === "bulk" && e.wMaxPacketSize !== 512) cfg.warnings.push(`config ${cfg.bConfigurationValue} bulk endpoint 0x${e.bEndpointAddress.toString(16).toUpperCase()} has invalid maxpacket ${e.wMaxPacketSize}`)
    this.wakeable = (cfg.bmAttributes & 0x20) !== 0
    const device: UsbDeviceInfo = {
      address: addr,
      speed: this.speed,
      vid: dd.idVendor,
      pid: dd.idProduct,
      bcdDevice: dd.bcdDevice,
      bcdUSB: dd.bcdUSB,
      maxPacket0: mps,
      ...strings,
      configuration: cfg.bConfigurationValue,
      powerMa: cfg.maxPowerMa,
      selfPowered: (cfg.bmAttributes & 0x40) !== 0,
      functions,
      warnings: cfg.warnings,
    }
    // HID: the report descriptor tells what the device is; SET_IDLE 0 as usbhid does (a STALL is fine).
    for (const h of functions) {
      if (h.kind !== "hid") continue
      const rep = yield* this.control(addr, { bmRequestType: 0x81, bRequest: REQ.GET_DESCRIPTOR, wValue: DESC.HID_REPORT << 8, wIndex: h.iface, wLength: h.reportLength }, undefined, mps)
      if (rep.ok) {
        h.layout = parseHidReport(rep.data)
        h.usage = hidKindOf(h.layout)
        for (const w of h.layout.warnings) this.log(this.lastTime, `hid-generic 0003:${hex4(device.vid)}:${hex4(device.pid)}: ${w}`)
      }
      yield* this.control(addr, { bmRequestType: 0x21, bRequest: HID_REQ.SET_IDLE, wValue: 0, wIndex: h.iface, wLength: 0 }, undefined, mps)
    }
    for (const w of cfg.warnings) this.log(this.lastTime, `usb 1-1: ${w}`)
    this.device = device
    this.state = "configured"
    this.log(this.lastTime, `usb 1-1: configured: ${functions.map((f) => (f.kind === "cdc" ? `ttyACM (cdc_acm) "${f.name}"` : f.kind === "hid" ? `hid ${f.usage}` : `interface ${f.iface} class 0x${f.class.toString(16)} (no driver)`)).join(", ") || "no interfaces"}`)
    this.events.push({ kind: "enumerated", time: this.lastTime, device })
    this.controlTask = this.spawn("control", this.controlPipe(), this.lastTime, 0)
    for (const h of this.hid.values()) this.startHid(h, this.lastTime)
    for (const c of this.early.splice(0)) this.apply(c, this.lastTime)
  }

  private giveUp(time: number, failure: { linux: string; windows: string }) {
    this.state = "failed"
    this.failure = failure
    this.log(time, `usb 1-1: ${failure.linux}; unable to enumerate USB device`)
    this.events.push({ kind: "failed", time, ...failure })
  }

  /** Which driver takes which interfaces: cdc_acm the CDC ACM pairs (by IAD or the union descriptor), usbhid the HID ones. */
  private bind(cfg: ConfigDescriptor, product: string | null): UsbFunctionInfo[] {
    const out: UsbFunctionInfo[] = []
    const taken = new Set<number>()
    const alt0 = cfg.interfaces.filter((i) => i.bAlternateSetting === 0)
    const byNum = new Map(alt0.map((i) => [i.bInterfaceNumber, i]))
    const altOf = (n: number) => cfg.interfaces.filter((i) => i.bInterfaceNumber === n)
    let fn = 0
    for (const comm of alt0) {
      if (taken.has(comm.bInterfaceNumber) || comm.bInterfaceClass !== CLASS.CDC || comm.bInterfaceSubClass !== 2) continue
      // The union functional descriptor (CDC 1.2 §5.2.3.2, subtype 6) names the data interface; else the next one.
      const union = comm.extra.find((d) => d[1] === DESC.CS_INTERFACE && d[2] === 0x06 && d.length >= 5)
      const dataNum = union ? union[4] : comm.bInterfaceNumber + 1
      const data = altOf(dataNum).find((i) => i.bInterfaceClass === CLASS.CDC_DATA && i.endpoints.length >= 2) ?? byNum.get(dataNum)
      const bulkIn = data?.endpoints.find((e) => e.bEndpointAddress & 0x80 && transferType(e) === "bulk")
      const bulkOut = data?.endpoints.find((e) => !(e.bEndpointAddress & 0x80) && transferType(e) === "bulk")
      if (!data || !bulkIn || !bulkOut) continue
      const notify = comm.endpoints.find((e) => e.bEndpointAddress & 0x80 && transferType(e) === "interrupt") ?? null
      const info: CdcFunction = { kind: "cdc", fn: fn++, comm: comm.bInterfaceNumber, data: dataNum, name: product ?? "USB serial", in: bulkIn, out: bulkOut, notify }
      taken.add(comm.bInterfaceNumber).add(dataNum)
      out.push(info)
      this.cdc.set(info.fn, { info, open: false, dtr: false, rts: false, coding: { baud: 9600, stopBits: 0, parity: 0, dataBits: 8 }, tx: [], inToggle: 0, outToggle: 0, notifyToggle: 0, reader: null, writer: null, notifier: null })
    }
    for (const i of alt0) {
      if (taken.has(i.bInterfaceNumber)) continue
      if (i.bInterfaceClass === CLASS.HID) {
        const input = i.endpoints.find((e) => e.bEndpointAddress & 0x80 && transferType(e) === "interrupt")
        if (input) {
          const info: HidFunction = { kind: "hid", fn: fn++, iface: i.bInterfaceNumber, name: product ?? "USB HID", usage: "HID device", in: input, out: i.endpoints.find((e) => !(e.bEndpointAddress & 0x80) && transferType(e) === "interrupt") ?? null, reportLength: hidReportLength(i.extra) ?? 64, layout: null }
          out.push(info)
          this.hid.set(info.fn, { info, toggle: 0, outToggle: 0, reader: null })
          taken.add(i.bInterfaceNumber)
          continue
        }
      }
      out.push({ kind: "other", fn: fn++, iface: i.bInterfaceNumber, name: product ?? "USB device", class: i.bInterfaceClass })
      taken.add(i.bInterfaceNumber)
    }
    return out
  }

  // --- drivers -------------------------------------------------------------------------------

  /** The default pipe's queue: class requests one after another, as usb_control_msg serializes them. */
  private *controlPipe(): Co<void> {
    for (;;) {
      const q = this.controlQueue.shift()
      if (!q) {
        yield { t: "park", until: Infinity }
        continue
      }
      if (!q.setup) {
        q.done({ ok: true, data: new Uint8Array(0) })
        continue
      }
      const res = yield* this.control(this.address, q.setup, q.data, this.device?.maxPacket0 ?? 64)
      q.done(res)
    }
  }

  private request(setup: Setup | null, data: Uint8Array | undefined, now: number, done: (r: ControlResult) => void = () => {}) {
    this.controlQueue.push({ setup, data, done })
    if (this.controlTask?.parked) {
      this.controlTask.parked = false
      this.controlTask.due = now
    }
  }

  get speed() {
    return this.high ? ("high" as const) : ("full" as const)
  }
  /** Suspend as Linux does it: remote wakeup is armed first when the device offers it (usb_port_suspend). */
  private suspend(now: number) {
    if (this.suspended || !this.dev.busPower) return
    this.request(this.wakeable ? featureRequest(REQ.SET_FEATURE) : null, undefined, now, () => {
      if (this.suspended || this.sofEpoch === null) return
      const at = this.lastTime
      this.suspended = true
      this.sofs = at - this.sofEpoch
      this.sofEpoch = null
      this.busFree = Infinity
      this.log(at, `usb 1-1: usb suspend, wakeup ${Number(this.wakeable)}`)
      this.dev.busPower!("suspend")
    })
  }
  private resume(now: number, why: string) {
    if (!this.suspended) return
    this.suspended = false
    this.log(now, `usb 1-1: ${why}`)
    this.spawn("resume", this.resuming(), now, 0)
    this.dev.busPower!("resume")
  }
  private *resuming(): Co<void> {
    const { time } = yield { t: "wait", seconds: RESUME_S }
    this.sofEpoch = time - this.sofs
    this.busFree = time + RESUME_RECOVERY_S
    this.dev.busPower!("active")
    if (this.wakeable) this.request(featureRequest(REQ.CLEAR_FEATURE), undefined, time)
  }
  /** The device drives resume signalling itself. */
  remoteWakeup(now: number) {
    if (this.wakeable) this.resume(now, "usb wakeup-resume")
    this.onSchedule()
  }

  private apply(cmd: UsbCommand, now: number) {
    if (cmd.kind === "vbus") return
    if (cmd.kind === "suspend" && cmd.on) return this.suspend(now)
    this.resume(now, "usb resume")
    if (cmd.kind === "suspend") return
    if (cmd.kind === "hid-output") {
      const h = this.hid.get(cmd.fn)
      if (!h) return
      if (h.info.out) this.spawn("hid-out", this.hidOut(h, cmd.report), now, 2)
      // usbhid's SET_REPORT(Output): the report ID in wValue's low byte, and still first in the data (hid_hw_raw_request).
      else this.request({ bmRequestType: 0x21, bRequest: HID_REQ.SET_REPORT, wValue: 0x0200 | (h.info.layout?.usesIds ? cmd.report[0] : 0), wIndex: h.info.iface, wLength: cmd.report.length }, cmd.report, now)
      return
    }
    const p = this.cdc.get(cmd.fn)
    if (!p) return
    const iface = p.info.comm
    const lines = (dtr: boolean, rts: boolean) =>
      this.request({ bmRequestType: 0x21, bRequest: CDC_REQ.SET_CONTROL_LINE_STATE, wValue: (dtr ? 1 : 0) | (rts ? 2 : 0), wIndex: iface, wLength: 0 }, undefined, now, (r) => {
        if (!r.ok) this.events.push({ kind: "cdc-error", time: this.lastTime, fn: p.info.fn, what: `SET_CONTROL_LINE_STATE: ${r.why}` })
      })
    const coding = (c: LineCoding) =>
      this.request({ bmRequestType: 0x21, bRequest: CDC_REQ.SET_LINE_CODING, wValue: 0, wIndex: iface, wLength: 7 }, lineCodingBytes(c), now, (r) => {
        if (!r.ok) this.events.push({ kind: "cdc-error", time: this.lastTime, fn: p.info.fn, what: `SET_LINE_CODING: ${r.why}` })
      })
    switch (cmd.kind) {
      case "cdc-open":
        // cdc-acm's open: the line coding, then DTR/RTS (acm_port_activate), then reads are submitted.
        p.open = true
        p.coding = cmd.coding
        p.dtr = cmd.dtr
        p.rts = cmd.rts
        coding(cmd.coding)
        lines(cmd.dtr, cmd.rts)
        if (!p.reader) p.reader = this.spawn(`acm${p.info.fn}-in`, this.cdcRead(p), now, 2)
        if (p.info.notify && !p.notifier) p.notifier = this.spawn(`acm${p.info.fn}-notify`, this.cdcNotify(p), now, 1)
        break
      case "cdc-close":
        // Close drops DTR and RTS (HUPCL) and kills the reads: the device's IN endpoint then NAKs, as with no program on the port.
        p.open = false
        this.kill(p.reader)
        this.kill(p.notifier)
        this.kill(p.writer)
        p.reader = p.notifier = p.writer = null
        p.tx.length = 0
        if (p.dtr || p.rts) lines(false, false)
        p.dtr = p.rts = false
        break
      case "cdc-lines":
        p.dtr = cmd.dtr
        p.rts = cmd.rts
        lines(cmd.dtr, cmd.rts)
        break
      case "cdc-coding":
        p.coding = cmd.coding
        coding(cmd.coding)
        break
      case "cdc-break":
        this.request({ bmRequestType: 0x21, bRequest: CDC_REQ.SEND_BREAK, wValue: cmd.ms, wIndex: iface, wLength: 0 }, undefined, now)
        break
      case "cdc-write":
        if (!p.open) break
        p.tx.push(cmd.data)
        if (!p.writer) p.writer = this.spawn(`acm${p.info.fn}-out`, this.cdcWrite(p), now, 2)
        else if (p.writer.parked) {
          p.writer.parked = false
          p.writer.due = now
        }
        break
    }
  }

  /** Bulk IN reads, one URB of 4 KB after another; a short packet ends one. */
  private *cdcRead(p: CdcPort): Co<void> {
    const ep = p.info.in.bEndpointAddress & 0x0f
    let tries = 0
    for (;;) {
      const r = yield { t: "in", addr: this.address, ep }
      if (r.kind === "nak") {
        yield { t: "park", until: Infinity }
        continue
      }
      if (r.kind === "stall") {
        this.events.push({ kind: "cdc-error", time: r.time, fn: p.info.fn, what: `bulk IN 0x${p.info.in.bEndpointAddress.toString(16)} stalled` })
        return
      }
      if (r.kind !== "data") {
        if (++tries >= TRANSACTION_TRIES) {
          this.events.push({ kind: "cdc-error", time: r.time, fn: p.info.fn, what: `bulk IN: no answer (-71)` })
          tries = 0
          yield { t: "wait", seconds: FRAME_S }
        }
        continue
      }
      tries = 0
      if (r.pid !== p.inToggle) continue
      p.inToggle = (p.inToggle ^ 1) as Pid
      if (r.data.length) this.events.push({ kind: "cdc", time: r.time, fn: p.info.fn, data: r.data.slice() })
    }
  }

  /** The notification endpoint, polled at its interval. */
  private *cdcNotify(p: CdcPort): Co<void> {
    const ep = p.info.notify!.bEndpointAddress & 0x0f
    const interval = pollInterval(p.info.notify!, this.high)
    let buf: number[] = []
    for (;;) {
      const r = yield { t: "in", addr: this.address, ep }
      if (r.kind === "stall") return
      if (r.kind === "data" && r.pid === p.notifyToggle) {
        p.notifyToggle = (p.notifyToggle ^ 1) as Pid
        for (const b of r.data) buf.push(b)
        // SERIAL_STATE: bmRequestType 0xA1, bNotification 0x20, two bytes of state after the 8-byte header.
        if (r.data.length < p.info.notify!.wMaxPacketSize) {
          if (buf.length >= 10 && buf[1] === 0x20) this.events.push({ kind: "cdc-state", time: r.time, fn: p.info.fn, state: buf[8] | (buf[9] << 8) })
          buf = []
        }
      }
      yield { t: "wait", seconds: interval }
    }
  }

  /** Bulk OUT: what was written, in max-packet pieces. */
  private *cdcWrite(p: CdcPort): Co<void> {
    const ep = p.info.out.bEndpointAddress & 0x0f
    const mps = p.info.out.wMaxPacketSize
    for (;;) {
      const chunk = p.tx.shift()
      if (!chunk) {
        yield { t: "park", until: Infinity }
        continue
      }
      for (let at = 0; at < chunk.length; ) {
        const piece = chunk.subarray(at, Math.min(chunk.length, at + mps))
        const r = yield { t: "out", addr: this.address, ep, data: piece, pid: p.outToggle }
        if (r.kind === "ack") {
          p.outToggle = (p.outToggle ^ 1) as Pid
          at += piece.length
        } else if (r.kind === "nak") yield { t: "park", until: Infinity }
        else if (r.kind === "stall") {
          this.events.push({ kind: "cdc-error", time: r.time, fn: p.info.fn, what: `bulk OUT 0x${p.info.out.bEndpointAddress.toString(16)} stalled` })
          p.tx.length = 0
          break
        } else yield { t: "wait", seconds: FRAME_S }
      }
    }
  }

  private startHid(h: HidPort, now: number) {
    h.reader = this.spawn(`hid${h.info.fn}-in`, this.hidRead(h), now, 1)
  }

  private *hidRead(h: HidPort): Co<void> {
    const ep = h.info.in.bEndpointAddress & 0x0f
    const interval = pollInterval(h.info.in, this.high)
    for (;;) {
      const r = yield { t: "in", addr: this.address, ep }
      if (r.kind === "stall") return
      if (r.kind === "data" && r.pid === h.toggle) {
        h.toggle = (h.toggle ^ 1) as Pid
        this.events.push({ kind: "hid", time: r.time, fn: h.info.fn, report: r.data.slice() })
      }
      yield { t: "wait", seconds: interval }
    }
  }

  private *hidOut(h: HidPort, report: Uint8Array): Co<void> {
    const ep = h.info.out!.bEndpointAddress & 0x0f
    for (let tries = 0; tries < 1000; tries++) {
      const r = yield { t: "out", addr: this.address, ep, data: report, pid: h.outToggle }
      if (r.kind === "ack") {
        h.outToggle = (h.outToggle ^ 1) as Pid
        return
      }
      if (r.kind === "stall") return
      yield { t: "wait", seconds: pollInterval(h.info.out!, this.high) }
    }
  }

}

/** Transactions that need the bus free; waits, parks and the end of a reset do not. */
const onBus = (tx: Tx) => tx.t === "setup" || tx.t === "in" || tx.t === "out" || tx.t === "reset"

const highSpeedSeconds = (bytes: number) => (bytes + HS_OVERHEAD_BYTES) * 8 * STUFFING * HS_BIT_S
const featureRequest = (bRequest: number): Setup => ({ bmRequestType: 0, bRequest, wValue: 1, wIndex: 0, wLength: 0 })

/** An interrupt endpoint's polling period: bInterval frames, rounded down to a power of two as xHCI does; 2^(bInterval-1) microframes at high speed (USB 2.0 §9.6.6). */
function pollInterval(e: EndpointDescriptor, high: boolean): number {
  if (high) return 2 ** (Math.min(16, Math.max(1, e.bInterval)) - 1) * MICROFRAME_S
  const frames = Math.max(1, e.bInterval)
  return 2 ** Math.floor(Math.log2(frames)) * FRAME_S
}

const hex4 = (n: number) => n.toString(16).padStart(4, "0")
function hexBytes(b: Uint8Array): string {
  const head = [...b.subarray(0, 18)].map((x) => x.toString(16).padStart(2, "0")).join(" ")
  return b.length > 18 ? `${head} …` : head
}
