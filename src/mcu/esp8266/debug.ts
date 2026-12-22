import type { DebugTarget } from "../debugger"
import { BreakpointSet } from "../breakpoints"
import { CAUSE, SR, type LxCpu } from "./cpu"
import type { Insn } from "./decode"

const CALLS = new Set(["call0", "callx0"])
const FAULTS: Record<number, string> = {
  [CAUSE.ILLEGAL]: "illegal instruction",
  [CAUSE.FETCH]: "no code at this address",
  [CAUSE.DIVIDE]: "division by zero",
  [CAUSE.UNALIGNED]: "unaligned access",
  [CAUSE.LOAD_PROHIBITED]: "read from an address that is not memory",
  [CAUSE.STORE_PROHIBITED]: "write to an address that is not memory",
}

export class LxDebugTarget implements DebugTarget {
  readonly breakpoints = new BreakpointSet()
  readonly callSizes = [3] as const
  readonly context = 0
  dbgActive = false
  dbgSplit = null
  stop = false
  private readonly cpu: LxCpu
  private readonly insnAt: (addr: number) => Insn | null
  private readonly due: () => boolean

  constructor(cpu: LxCpu, insnAt: (addr: number) => Insn | null, due: () => boolean) {
    this.cpu = cpu
    this.insnAt = insnAt
    this.due = due
    this.breakpoints.onChange = () => cpu.invalidate()
    cpu.stops = this.breakpoints
  }
  get pc() {
    return this.cpu.pc
  }
  setPc(addr: number) {
    this.cpu.pc = addr >>> 0
  }
  get sp() {
    return this.cpu.a[1] >>> 0
  }
  flushBlocks() {}
  exceptionDue() {
    return this.due()
  }
  callSize(addr: number) {
    return CALLS.has(this.insnAt(addr)?.op ?? "") ? 3 : 0
  }
  breakSize(addr: number) {
    const i = this.insnAt(addr)
    return i && (i.op === "break" || i.op === "break.n") ? i.len : 0
  }
  callReturn() {
    return this.cpu.a[0] >>> 0
  }
  caughtFault(cause: number) {
    const what = FAULTS[cause]
    if (!what) return null
    const at = (this.cpu.sr[SR.EXCVADDR] >>> 0).toString(16).padStart(8, "0")
    return { detail: `${what}${cause === CAUSE.LOAD_PROHIBITED || cause === CAUSE.STORE_PROHIBITED || cause === CAUSE.UNALIGNED ? `: 0x${at}` : ""}` }
  }
}
