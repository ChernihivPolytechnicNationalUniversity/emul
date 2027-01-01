import type { Cpu } from "../cpu"
import type { Instr } from "../decode"
import type { Scs } from "../scs"
import type { M33Debug } from "./debug"

/** What an Armv8-M Mainline core has besides an Armv7-M one; the shared core asks it where the two differ. */
export interface V8m {
  readonly debug: M33Debug
  /** From the end of an instruction to the first one of a handler. */
  readonly entryCycles: number
  decode(hw1: number, hw2: number, addr: number, inIT: boolean): Instr
  /** The instructions of a straight run with the cycles each takes after the ones before it. */
  pace(addrs: readonly number[], instrs: readonly Instr[]): Instr[]
  /** The cycles of one instruction run on its own, after whatever ran before it. */
  cost(pc: number, instr: Instr, executed: boolean): number
  /** The cycles a jump costs more for where it lands. */
  landing(to: number): number
  reset(): void
  resetSystem(scs: Scs): void
  /** A system register of Armv8-M's own, undefined for one both architectures share. */
  readSystem(offset: number): number | undefined
  writeSystem(offset: number, value: number): boolean
}

export type V8mSupport = { make(cpu: Cpu): V8m }

/** A coprocessor on the core's port (Armv8-M ARM); an operation it does not know gives `undefined`. */
export interface Coprocessor {
  cdp(op1: number, crd: number, crn: number, crm: number, op2: number, second: boolean): boolean
  write(op1: number, crn: number, crm: number, op2: number, value: number, second: boolean): boolean
  read(op1: number, crn: number, crm: number, op2: number, second: boolean): number | undefined
  writePair(op1: number, crm: number, low: number, high: number, second: boolean): boolean
  readPair(op1: number, crm: number, second: boolean): readonly [number, number] | undefined
}
