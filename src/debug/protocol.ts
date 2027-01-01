/**
 * What the debugger's two halves say to each other: the UI (DWARF, the views) and the core
 * (wherever it runs: the simulation worker or a worker of its own). Plain data throughout,
 * since it crosses worker boundaries.
 */

/** A breakpoint as the user set it. The core resolves it against whatever image it has, on every load. */
export type BreakpointSpec =
  | { id: string; kind: "line"; path: string; line: number; enabled: boolean }
  | { id: string; kind: "function"; name: string; enabled: boolean }
  | { id: string; kind: "address"; address: number; enabled: boolean }

export type StopReason =
  /** A breakpoint the user set. */
  | "breakpoint"
  /** A step finished. */
  | "step"
  /** The bench was paused. */
  | "pause"
  /** A BKPT instruction in the program. */
  | "bkpt"
  /** A fault exception was entered (vector catch). */
  | "exception"
  /** The core reset in the middle of a step. */
  | "reset"

export type DebugStop = {
  reason: StopReason
  pc: number
  /** Which core of a chip with several. */
  core?: number
  /** Which breakpoint, for `breakpoint`. */
  breakpoint?: string
  /** The exception number, for `exception`. */
  exception?: number
  /** A line for the status bar: the fault's description, the BKPT immediate. */
  detail?: string
}

/**
 * A step, as the core performs it. `into`/`over` step one source line (the core has the line
 * table); `instruction` one instruction (`over` runs a call through); `until` runs to an
 * address, optionally only once the stack is back above `sp` (step out, run to cursor).
 */
export type StepRequest = { kind: "into" } | { kind: "over" } | { kind: "instruction"; over?: boolean } | { kind: "until"; addr: number; sp?: number }

/** What the loop tells a core about debugging. */
export type CoreDebugCommand =
  | { op: "breakpoints"; list: BreakpointSpec[] }
  /** Stop when a fault exception is entered, as a probe's vector catch does. */
  | { op: "catch"; faults: boolean }
  /** Go on from a stop: the instruction under a breakpoint runs once without stopping there again. */
  | { op: "resume" }
  | { op: "step"; step: StepRequest }

/** The core's registers at a stop, by architecture; `r` holds them by DWARF register number. */
export type CoreRegisters = ArmRegisters | AvrRegisters | XtensaRegisters | RiscvRegisters

type CommonRegisters = {
  /** The next instruction, a byte address. */
  pc: number
  /** The active stack pointer. */
  sp: number
  cycles: number
  instructions: number
  sleeping: boolean
}

export type ArmRegisters = CommonRegisters & {
  arch: "arm"
  /** r0–r15; r[13] is the active SP, r[15] the PC. */
  r: number[]
  xpsr: number
  msp: number
  psp: number
  primask: number
  basepri: number
  faultmask: number
  control: number
  /** Single-precision registers as bit patterns (d0–d15 overlay them); null without an FPU. */
  s: number[] | null
  fpscr: number
}

export type AvrRegisters = CommonRegisters & {
  arch: "avr"
  /** r0–r31 (DWARF 0–31), then SP as DWARF 32 counts it. */
  r: number[]
  sreg: number
  s: null
}

export type XtensaRegisters = CommonRegisters & {
  arch: "xtensa"
  /** a0–a15: a0 holds the return address, a1 is the stack pointer. */
  r: number[]
  ps: number
  sar: number
  /** Where a level-1 exception came from, and what it was. */
  epc1: number
  cause: number
  /** The exception vector in force: a core stopped there has just been interrupted at epc1. */
  vector: number
  s: null
}

export type RiscvRegisters = CommonRegisters & {
  arch: "riscv"
  /** x0–x31: x1 holds the return address, x2 is the stack pointer. */
  r: number[]
  mstatus: number
  /** Where the last trap came from, and what it was. */
  mepc: number
  mcause: number
  mtval: number
  mtvec: number
  /** Single-precision registers as bit patterns; null without an FPU. */
  s: number[] | null
  fcsr: number
}

/**
 * A change the debugger makes at a stop: bytes stored into memory as the core's own stores
 * would go (RAM and peripherals; flash, ROM and memory not set up refuse), or a core register
 * by name (ARM: r0–r12, sp, lr, pc, xpsr for its flags, msp, psp, primask, basepri, faultmask,
 * control, fpscr, s0–s31; AVR: r0–r31, sp, pc, sreg; Xtensa: a0–a15, pc, sar, ps; RISC-V: the ABI names or x1–x31, pc, mstatus, mepc).
 */
export type DebugWrite = { kind: "memory"; addr: number; bytes: Uint8Array } | { kind: "register"; reg: string; value: number }

/**
 * `blocks` asks for the peripheral blocks the emulator models, with their registers. `write`
 * is done first, in order, so the reply reads the state after it; what it could not do comes
 * back in `writeErrors`.
 */
export type InspectRequest = { regs?: boolean; ranges?: { addr: number; size: number }[]; blocks?: boolean; write?: DebugWrite[] }

/** A peripheral block the emulator models, and the registers it has. */
export type BlockInfo = { name: string; base: number; size: number; registers: { name: string; offset: number }[] }

/** Memory as read without side effects; `invalid` are the sub-ranges nothing answers at (unmapped). */
export type MemoryChunk = { addr: number; bytes: Uint8Array; invalid?: [number, number][] }

export type InspectReply = {
  regs: CoreRegisters | null
  memory: MemoryChunk[]
  blocks?: BlockInfo[]
  stop: DebugStop | null
  /** The core's own time, seconds since its last reset. */
  time: number
  halted: string | null
  /** Why writes of the request were refused, one message each. */
  writeErrors?: string[]
}
