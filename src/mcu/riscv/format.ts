import { SAVED, type RvInsn } from "./decode"
import { REGISTER_NAMES } from "./registers"
import { CONDITION, LOADS, STORES } from "./semantics"

const hex = (v: number) => `0x${(v >>> 0).toString(16)}`
const X = (n: number) => REGISTER_NAMES[n]
const FLOATS = ["ft0", "ft1", "ft2", "ft3", "ft4", "ft5", "ft6", "ft7", "fs0", "fs1", "fa0", "fa1", "fa2", "fa3", "fa4", "fa5", "fa6", "fa7", "fs2", "fs3", "fs4", "fs5", "fs6", "fs7", "fs8", "fs9", "fs10", "fs11", "ft8", "ft9", "ft10", "ft11"]
const CSRS: Record<number, string> = { 1: "fflags", 2: "frm", 3: "fcsr", 0x300: "mstatus", 0x301: "misa", 0x304: "mie", 0x305: "mtvec", 0x306: "mcounteren", 0x320: "mcountinhibit", 0x340: "mscratch", 0x341: "mepc", 0x342: "mcause", 0x343: "mtval", 0x344: "mip", 0xb00: "mcycle", 0xb02: "minstret", 0xb80: "mcycleh", 0xb82: "minstreth", 0xc00: "cycle", 0xc02: "instret", 0xf14: "mhartid", 0xbe0: "meiea", 0xbe1: "meipa", 0xbe2: "meifa", 0xbe3: "meipra", 0xbe4: "meinext", 0xbe5: "meicontext", 0xbf0: "msleep" }
const FROM_FLOAT = /^(feq|flt|fle|fclass|fcvt\.wu?\.s|fmv\.x\.w)$/
const TO_FLOAT = /^(fcvt\.s\.wu?|fmv\.w\.x)$/
const FUSED = /^fn?m(add|sub)$/
const ONE_SOURCE = new Set(["clz", "ctz", "cpop", "sext.b", "sext.h", "orc.b", "rev8", "brev8", "zip", "unzip", "fsqrt", "fclass", "th.ff0", "th.tstnbz"])
const IMMEDIATE = /^(addi|slti|sltiu|xori|ori|andi|slli|srli|srai|rori|bclri|bseti|binvi|bexti|insb)$/

const frame = (i: RvInsn) => `{ra${i.rs2 > 1 ? `, s0${i.rs2 > 2 ? `-${X(SAVED[i.rs2 - 1])}` : ""}` : ""}}, ${i.op === "cm.push" ? -i.imm : i.imm}`

/** An instruction as the assembler writes its uncompressed form. */
export function format(i: RvInsn): { mnemonic: string; operands: string; target: number | null } {
  const { op, rd, rs1, rs2, rs3, imm } = i
  const text = (mnemonic: string, operands = "", target: number | null = null) => ({ mnemonic, operands, target })
  if (op === "addi" && rd === 0 && rs1 === 0) return text("nop")
  if (op === "addi" && rs1 === 0) return text("li", `${X(rd)}, ${imm}`)
  if (op === "addi" && imm === 0) return text("mv", `${X(rd)}, ${X(rs1)}`)
  if (op === "lui") return text(i.upper === undefined ? "lui" : "auipc", `${X(rd)}, ${hex(i.upper ?? imm >>> 12)}`)
  if (op in CONDITION) return text(op, `${X(rs1)}, ${X(rs2)}, ${hex(imm)}`, imm >>> 0)
  if (op === "jal") return rd === 0 ? text("j", hex(imm), imm >>> 0) : text("jal", `${rd === 1 ? "" : `${X(rd)}, `}${hex(imm)}`, imm >>> 0)
  if (op === "jalr") return rd === 0 && rs1 === 1 && imm === 0 ? text("ret") : text(rd === 0 ? "jr" : "jalr", `${rd > 1 ? `${X(rd)}, ` : ""}${imm ? `${imm}(${X(rs1)})` : X(rs1)}`)
  if (op.startsWith("th.") && (op in LOADS || op in STORES)) return text(op, `${(LOADS[op] ?? STORES[op]).float ? FLOATS[rd] : X(rd)}, ${X(rs1)}, ${X(rs2)}, ${imm}`)
  if (op in LOADS) return text(op, `${LOADS[op].float ? FLOATS[rd] : X(rd)}, ${imm}(${X(rs1)})`)
  if (op in STORES) return text(op, `${STORES[op].float ? FLOATS[rs2] : X(rs2)}, ${imm}(${X(rs1)})`)
  if (op.startsWith("csr")) return text(op, `${X(rd)}, ${CSRS[imm] ?? hex(imm)}, ${op.endsWith("i") ? rs1 : X(rs1)}`)
  if (op === "lr") return text("lr.w", `${X(rd)}, (${X(rs1)})`)
  if (op === "sc" || op.startsWith("amo")) return text(`${op}.w`, `${X(rd)}, ${X(rs2)}, (${X(rs1)})`)
  if (op.startsWith("cm.mv")) return text(op, `${X(rs1)}, ${X(rs2)}`)
  if (op.startsWith("cm.")) return text(op, frame(i))
  if (IMMEDIATE.test(op)) return text(op, `${X(rd)}, ${X(rs1)}, ${imm}`)
  if (op === "h3.bextmi" || op === "h3.bextm") return text(op, `${X(rd)}, ${X(rs1)}, ${op === "h3.bextm" ? X(rs2) : imm & 31}, ${imm >> 8}`)
  if (FUSED.test(op)) return text(`${op}.s`, [rd, rs1, rs2, rs3].map((n) => FLOATS[n]).join(", "))
  if (FROM_FLOAT.test(op)) return text(/^f(eq|lt|le|class)$/.test(op) ? `${op}.s` : op, [X(rd), FLOATS[rs1], ...(/^f(eq|lt|le)$/.test(op) ? [FLOATS[rs2]] : [])].join(", "))
  if (TO_FLOAT.test(op)) return text(op, `${FLOATS[rd]}, ${X(rs1)}`)
  if (op[0] === "f" && !op.startsWith("fence")) return text(`${op}.s`, [FLOATS[rd], FLOATS[rs1], ...(ONE_SOURCE.has(op) ? [] : [FLOATS[rs2]])].join(", "))
  if (/^(fence|ecall|ebreak|mret|wfi|h3\.|th\.cache|illegal)/.test(op)) return text(op)
  return text(op, [X(rd), X(rs1), ...(ONE_SOURCE.has(op) ? [] : [X(rs2)])].join(", "))
}
