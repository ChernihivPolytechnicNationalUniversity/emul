import type { RvInsn } from "./decode"
import { JUMPS, LOADS, STORES } from "./semantics"

export type RvTiming = {
  taken: number
  jump: number
  misalignedTarget: number
  loadUse: number
  atomic: number
  divide: number
  multiply: number
  float: Partial<Record<string, number>>
}

export const HAZARD3_TIMING: RvTiming = { taken: 1, jump: 1, misalignedTarget: 1, loadUse: 1, atomic: 4, divide: 18, multiply: 1, float: {} }
export const E907_TIMING: RvTiming = { taken: 2, jump: 2, misalignedTarget: 0, loadUse: 1, atomic: 4, divide: 18, multiply: 2, float: { fdiv: 18, fsqrt: 18, fmadd: 2, fmsub: 2, fnmadd: 2, fnmsub: 2 } }

const DIVIDE = new Set(["div", "divu", "rem", "remu"])
const MULTIPLY = new Set(["mul", "mulh", "mulhsu", "mulhu"])
const storeData = (i: RvInsn) => i.op in STORES && !STORES[i.op].float
const FRAME = 10
const EXCLUSIVE = (op: string) => op === "lr" || op === "sc" || op.startsWith("amo")
function reads(i: RvInsn, r: number) {
  if (r === 0) return false
  if (i.op.startsWith("csr")) return !i.op.endsWith("i") && i.rs1 === r
  if (i.op === "cm.mvsa01") return r === FRAME || r === FRAME + 1
  if (i.op.startsWith("cm.") && i.op !== "cm.mva01s") return r === 2
  if (i.op === "h3.bextmi") return i.rs1 === r
  return i.rs1 === r || (i.rs2 === r && !storeData(i))
}

/** Clock cycles of an instruction before what its jump adds. */
export function cyclesOf(i: RvInsn, next: RvInsn | null, t: RvTiming): number {
  if (i.op in LOADS) return 1 + (next && !LOADS[i.op].float && reads(next, i.rd) ? t.loadUse : 0)
  if (DIVIDE.has(i.op)) return t.divide
  if (MULTIPLY.has(i.op)) return t.multiply
  if (i.op.startsWith("amo")) return t.atomic
  if (i.op === "lr" || i.op === "sc") return next && (reads(next, i.rd) || EXCLUSIVE(next.op)) ? 2 : 1
  if (i.op.startsWith("cm.mv")) return 2
  if (i.op.startsWith("cm.popret")) return 1 + Math.max(2, i.rs2) + (i.op === "cm.popretz" ? 1 : 0)
  if (i.op.startsWith("cm.")) return 1 + i.rs2
  if (i.op === "wfi") return 2
  if (i.op === "ecall" || i.op === "ebreak") return 2
  return t.float[i.op] ?? 1
}
export const jumps = (i: RvInsn) => JUMPS.has(i.op)
/** Whether a taken branch can be the one the predictor remembers: a backward one, except round a single aligned 16-bit instruction (RP2350 datasheet, 3.8.7.10.1). */
export const predictable = (target: number, pc: number) => target <= pc && !(pc - target === 2 && (target & 3) === 0)
