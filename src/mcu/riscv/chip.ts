import type { Firmware } from "../elf"
import type { CoreDebugCommand, DebugStop, DebugWrite, InspectReply, InspectRequest, MemoryChunk } from "@/debug/protocol"
import { CoreDebugger, DBG_STEP_QUIET, DBG_STOP } from "../debugger"
import { CpuHalt, emulatorError } from "../faults"
import type { RvCpu } from "./cpu"
import { registersOf, RvDebugTarget, writeRegister } from "./debug"

const NEVER = Infinity
const EVENTS_AT_ONCE = 0x8000
const EVENT_LEAD = 1e-12

export type Timed = { readonly expiry: number; expire(): void }
export type Bytes = { bytes: Uint8Array; at: number; writable: boolean }

/** A chip round one RISC-V core: its time, the events in it, and the debugger. */
export abstract class RvChip {
  abstract readonly cpu: RvCpu
  protected abstract readonly timed: Timed[]
  firmware: Firmware | null = null
  halted: CpuHalt | null = null
  problem: string | null = null
  resets = 0
  readonly unmodelled = new Map<number, { reads: number; writes: number }>()
  readonly limitations = new Map<string, number>()
  protected now = 0
  protected hz = 1
  private baseTime = 0
  private baseCycles = 0
  private nextEvent = 0
  private lead = 0
  private stale = true
  private stopped = false
  private busyUntil = 0
  protected restartAt = NEVER
  private target: RvDebugTarget | null = null
  private readonly inputs: { pin: number; level: boolean; at: number }[] = []

  protected abstract restart(): void
  protected abstract setInput(pin: number, level: boolean): void
  /** Lets the core take an interrupt or wake. */
  protected abstract check(): void
  /** Runs a boot ROM function if the core stands at one. */
  protected abstract callRom(): boolean
  protected abstract runCore(limit: number): void
  protected abstract memoryAt(addr: number): Bytes | null
  protected abstract pending(): boolean
  protected idle() {}
  protected get stands() {
    return this.cpu.waiting
  }

  get time() {
    return this.baseTime + (this.now - this.baseCycles) / this.hz + this.lead
  }
  get systemHz() {
    return this.hz
  }
  protected cycleOf(time: number) {
    return this.baseCycles + (time - this.baseTime) * this.hz
  }
  private cycleReaching(time: number) {
    const cycle = Math.ceil(this.cycleOf(time) - 1e-6)
    return this.baseTime + (cycle - this.baseCycles) / this.hz < time ? cycle + 1 : cycle
  }
  protected setClock(hz: number) {
    if (hz === this.hz) return
    const now = this.time
    this.baseTime = now
    this.baseCycles = this.now
    this.hz = hz
    this.reschedule()
  }
  protected clearTime() {
    this.now = this.baseCycles = this.baseTime = this.busyUntil = 0
    this.cpu.cycles = this.cpu.instructions = 0
    this.restartAt = NEVER
    this.resets = 0
    this.inputs.length = 0
    this.unmodelled.clear()
    this.limitations.clear()
  }
  /** Brings the chip's clock to the core, whose cycles are ahead of it inside a slice. */
  protected enter() {
    if (!this.stands) this.now = Math.max(this.now, this.cpu.cycles)
  }
  protected wake() {
    this.enter()
    if (!this.cpu.waiting) return
    this.cpu.waiting = false
    this.cpu.cycles = Math.max(this.cpu.cycles, this.now)
  }
  protected attend() {
    this.cpu.attention = true
    this.cpu.limit = 0
  }
  busy(seconds: number) {
    this.busyUntil = this.cpu.cycles + Math.ceil(seconds * this.hz)
  }
  unsupported(what: string) {
    this.limitations.set(what, (this.limitations.get(what) ?? 0) + 1)
  }
  protected note(addr: number, kind: "reads" | "writes") {
    const hit = this.unmodelled.get(addr) ?? { reads: 0, writes: 0 }
    hit[kind]++
    this.unmodelled.set(addr, hit)
  }

  setPadAt(pin: number, level: boolean, time: number) {
    if (time <= this.time) return this.setInput(pin, level)
    let i = this.inputs.length
    while (i > 0 && this.inputs[i - 1].at > time) i--
    this.inputs.splice(i, 0, { pin, level, at: time })
    this.reschedule()
  }
  requestStop() {
    this.stopped = true
    this.cpu.limit = 0
  }
  reschedule() {
    if (this.stale) return
    this.stale = true
    this.cpu.limit = 0
  }
  private plan() {
    this.stale = false
    let at = Math.min(this.restartAt, this.inputs.length ? this.inputs[0].at : NEVER)
    for (const p of this.timed) {
      const due = p.expiry
      if (due < at) at = due
    }
    this.nextEvent = at === NEVER ? NEVER : Math.ceil(this.cycleOf(at) - 1e-6)
  }
  private runEvents() {
    const now = this.time + EVENT_LEAD
    if (this.restartAt <= now) {
      this.restartAt = NEVER
      this.resets++
      return this.restart()
    }
    while (this.inputs.length && this.inputs[0].at <= now) {
      const e = this.inputs.shift()!
      this.setInput(e.pin, e.level)
    }
    this.lead = EVENT_LEAD
    for (const p of this.timed) for (let n = 0; n < EVENTS_AT_ONCE && p.expiry <= now; n++) p.expire()
    this.lead = 0
    this.reschedule()
  }
  runUntil(end: number) {
    this.stopped = false
    while (!this.halted && !this.stopped && !this.debugStop) {
      const stop = this.cycleReaching(end)
      if (this.now >= stop) break
      if (this.stale) this.plan()
      if (this.now >= this.nextEvent) this.runEvents()
      else this.slice(Math.min(this.nextEvent, stop))
    }
    return !this.halted && !this.debugStop
  }
  private slice(limit: number) {
    const c = this.cpu
    if (c.attention) this.check()
    if (this.stands) {
      this.idle()
      if (!this.stale) this.now = limit
      return
    }
    if (this.busyUntil > c.cycles) {
      c.cycles = Math.min(this.busyUntil, limit)
      this.now = Math.max(this.now, c.cycles)
      return
    }
    try {
      if (this.callRom()) c.cycles += 20
      else if (c.dbg && this.checked(c.dbg)) return void (this.now = Math.max(this.now, c.cycles))
      else if (this.target && (this.target.dbgActive || c.stops?.has(c.pc))) c.step()
      else this.runCore(limit)
    } catch (e) {
      if (c.dbg && e instanceof CpuHalt && e.reason === "bkpt") {
        c.pc = e.pc
        c.dbg.onBkpt(e.detail)
      } else this.halted = e instanceof CpuHalt ? e : emulatorError(e, c.pc)
    }
    this.now = Math.max(this.now, c.cycles)
  }

  private checked(dbg: CoreDebugger): boolean {
    if (dbg.stop) return true
    if (!this.target!.dbgActive && !this.cpu.stops?.has(this.cpu.pc)) return false
    const act = dbg.check()
    if (act === DBG_STEP_QUIET) {
      this.cpu.step()
      return true
    }
    return act === DBG_STOP
  }
  get debugger(): CoreDebugger {
    const c = this.cpu
    if (!c.dbg) {
      this.target = new RvDebugTarget(c, () => this.pending())
      c.dbg = new CoreDebugger(this.target)
      c.dbg.onLoad(this.firmware)
    }
    return c.dbg
  }
  debug(cmd: CoreDebugCommand) {
    const d = this.debugger
    if (cmd.op === "breakpoints") d.setBreakpoints(cmd.list)
    else if (cmd.op === "catch") d.catchFaults = cmd.faults
    else if (cmd.op === "resume") d.resume()
    else if (this.cpu.lockup) d.onStuck("exception", { exception: this.cpu.lockup.cause })
    else d.step(cmd.step)
  }
  get debugStop(): DebugStop | null {
    return this.cpu.dbg?.stop ?? null
  }
  inspect(req: InspectRequest): InspectReply {
    const writeErrors = req.write?.length ? req.write.map((w) => this.applyWrite(w)).filter((e): e is string => e !== null) : undefined
    const memory = (req.ranges ?? []).map((q) => this.peekRange(q.addr >>> 0, Math.max(0, Math.min(q.size, 1 << 20))))
    return { regs: req.regs ? registersOf(this.cpu) : null, memory, stop: this.debugStop, time: this.time, halted: this.halted?.message ?? null, writeErrors }
  }
  private peekRange(addr: number, size: number): MemoryChunk {
    const bytes = new Uint8Array(size)
    const invalid: [number, number][] = []
    for (let i = 0; i < size; i++) {
      const m = this.memoryAt(addr + i)
      if (m) bytes[i] = m.bytes[m.at]
      else if (invalid.at(-1)?.[1] === addr + i) invalid.at(-1)![1]++
      else invalid.push([addr + i, addr + i + 1])
    }
    return invalid.length ? { addr, bytes, invalid } : { addr, bytes }
  }
  private applyWrite(w: DebugWrite): string | null {
    if (w.kind === "register") return writeRegister(this.cpu, w.reg, w.value) ? null : `${w.reg} is not a register of this core`
    const at = `0x${w.addr.toString(16)}`
    const m = this.memoryAt(w.addr)
    if (!m || m.at + w.bytes.length > m.bytes.length) return `nothing answers at ${at}`
    if (!m.writable) return `${at} is in flash, which only a new build changes`
    m.bytes.set(w.bytes, m.at)
    this.cpu.invalidate()
    return null
  }
}
