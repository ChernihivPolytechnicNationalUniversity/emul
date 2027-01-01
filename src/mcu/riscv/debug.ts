import type { RiscvRegisters } from "@/debug/protocol"
import { BreakpointSet } from "../breakpoints"
import type { DebugTarget } from "../debugger"
import { CAUSE, type RvCpu } from "./cpu"
import { registerIndex } from "./registers"

const FAULTS: Record<number, string> = {
  [CAUSE.FETCH_MISALIGNED]: "jump to an odd address",
  [CAUSE.FETCH]: "no code at this address",
  [CAUSE.ILLEGAL]: "illegal instruction",
  [CAUSE.LOAD_MISALIGNED]: "unaligned read",
  [CAUSE.LOAD]: "read from an address that is not memory",
  [CAUSE.STORE_MISALIGNED]: "unaligned write",
  [CAUSE.STORE]: "write to an address that is not memory",
}
const WITH_ADDRESS = new Set<number>([CAUSE.LOAD_MISALIGNED, CAUSE.LOAD, CAUSE.STORE_MISALIGNED, CAUSE.STORE, CAUSE.FETCH])
export const faultText = (cause: number) => FAULTS[cause] ?? (cause === CAUSE.BREAKPOINT ? "a breakpoint instruction, where the SDK leaves a program that has ended or called panic" : `exception ${cause}`)

export class RvDebugTarget implements DebugTarget {
  readonly breakpoints = new BreakpointSet()
  readonly callSizes = [4, 2] as const
  dbgActive = false
  dbgSplit = null
  stop = false
  private readonly cpu: RvCpu
  private readonly due: () => boolean

  constructor(cpu: RvCpu, due: () => boolean) {
    this.cpu = cpu
    this.due = due
    this.breakpoints.onChange = () => cpu.invalidate()
    cpu.stops = this.breakpoints
  }
  get context() {
    return 0
  }
  get pc() {
    return this.cpu.pc
  }
  setPc(addr: number) {
    this.cpu.pc = addr >>> 0
    this.cpu.lockup = null
  }
  get sp() {
    return this.cpu.x[2] >>> 0
  }
  flushBlocks() {}
  exceptionDue() {
    return this.due()
  }
  callSize(addr: number) {
    const i = this.cpu.insnAt(addr)
    return i && (i.op === "jal" || i.op === "jalr") && (i.rd === 1 || i.rd === 5) ? i.len : 0
  }
  breakSize(addr: number) {
    const i = this.cpu.insnAt(addr)
    return i?.op === "ebreak" ? i.len : 0
  }
  callReturn() {
    return (this.cpu.x[1] & ~1) >>> 0
  }
  caughtFault(cause: number) {
    const what = FAULTS[cause]
    if (!what) return null
    return { detail: `${what}${WITH_ADDRESS.has(cause) ? `: 0x${(this.cpu.trapValue >>> 0).toString(16).padStart(8, "0")}` : ""}` }
  }
}

export const registersOf = (c: RvCpu): RiscvRegisters => ({
  arch: "riscv",
  r: Array.from(c.x.subarray(0, 32), (v) => v >>> 0),
  pc: c.pc,
  sp: c.x[2] >>> 0,
  mstatus: c.mstatus >>> 0,
  mcause: c.mcause >>> 0,
  mepc: c.mepc >>> 0,
  mtval: c.mtval >>> 0,
  mtvec: c.mtvec >>> 0,
  s: c.config.isa.float ? Array.from(c.f, (v) => v >>> 0) : null,
  fcsr: c.fcsr,
  cycles: c.cycles,
  instructions: c.instructions,
  sleeping: c.waiting,
})

/** Writes a register by its ABI or numeric name; false when the core has none by that name. */
export function writeRegister(c: RvCpu, name: string, value: number): boolean {
  const index = registerIndex(name)
  if (index > 0 && index < 32) c.x[index] = value
  else if (name === "pc") {
    c.pc = (value & ~1) >>> 0
    c.lockup = null
    if (c.dbg?.stop) c.dbg.stop = { ...c.dbg.stop, pc: c.pc }
  } else if (name === "mstatus" || name === "mepc") c.writeCsr(name === "mstatus" ? 0x300 : 0x341, value)
  else return false
  return true
}
