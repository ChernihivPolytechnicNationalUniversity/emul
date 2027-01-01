import type { RvInsn } from "./decode"

export type Field = "rd" | "rs1" | "rs2" | "rs3" | "imm"
export type Names = Record<Field, string>

const X = (n: string) => `x[${n}]`
const alu = (expression: (a: string, b: string, k: Names) => string) => (k: Names) => `${X(k.rd)} = ${expression(X(k.rs1), X(k.rs2), k)};`
const own = (expression: (a: string, b: string, d: string) => string) => alu((a, b, k) => expression(a, b, X(k.rd)))
/** On pairs of registers: the high halves first, with what the low ones carry. */
const wide = (expression: (a: string, b: string) => string, carry: (a: string, b: string) => string) => (k: Names) => {
  const next = (n: string) => X(`${n} + 1`)
  return `${next(k.rd)} = ${expression(next(k.rs1), next(k.rs2))} + ${carry(X(k.rs1), X(k.rs2))}; ${X(k.rd)} = ${expression(X(k.rs1), X(k.rs2))};`
}
const f = (expression: (a: string, b: string, k: Names) => string) => (k: Names) => `f[${k.rd}] = ${expression(`f[${k.rs1}]`, `f[${k.rs2}]`, k)};`
const compare = (op: string) => (k: Names) => `${X(k.rd)} = F.compare(c, "${op}", f[${k.rs1}], f[${k.rs2}]);`
const fused = (product: boolean, addend: boolean) => (k: Names) => `f[${k.rd}] = F.fused(c, f[${k.rs1}]${product ? " ^ -2147483648" : ""}, f[${k.rs2}], f[${k.rs3}]${addend ? " ^ -2147483648" : ""}, ${k.imm});`

export const PURE: Record<string, (k: Names) => string> = {
  lui: (k) => `${X(k.rd)} = ${k.imm};`,
  add: alu((a, b) => `${a} + ${b}`),
  sub: alu((a, b) => `${a} - ${b}`),
  sll: alu((a, b) => `${a} << ${b}`),
  slt: alu((a, b) => `${a} < ${b} ? 1 : 0`),
  sltu: alu((a, b) => `(${a} >>> 0) < (${b} >>> 0) ? 1 : 0`),
  xor: alu((a, b) => `${a} ^ ${b}`),
  srl: alu((a, b) => `${a} >>> ${b}`),
  sra: alu((a, b) => `${a} >> ${b}`),
  or: alu((a, b) => `${a} | ${b}`),
  and: alu((a, b) => `${a} & ${b}`),
  addi: alu((a, _, k) => `${a} + ${k.imm}`),
  slti: alu((a, _, k) => `${a} < ${k.imm} ? 1 : 0`),
  sltiu: alu((a, _, k) => `(${a} >>> 0) < (${k.imm} >>> 0) ? 1 : 0`),
  xori: alu((a, _, k) => `${a} ^ ${k.imm}`),
  ori: alu((a, _, k) => `${a} | ${k.imm}`),
  andi: alu((a, _, k) => `${a} & ${k.imm}`),
  slli: alu((a, _, k) => `${a} << ${k.imm}`),
  srli: alu((a, _, k) => `${a} >>> ${k.imm}`),
  srai: alu((a, _, k) => `${a} >> ${k.imm}`),
  mul: alu((a, b) => `Math.imul(${a}, ${b})`),
  mulh: alu((a, b) => `B.mulh(${a}, ${b})`),
  mulhsu: alu((a, b) => `B.mulhsu(${a}, ${b})`),
  mulhu: alu((a, b) => `B.mulhu(${a}, ${b})`),
  div: alu((a, b) => `${b} === 0 ? -1 : ${a} / ${b}`),
  divu: alu((a, b) => `${b} === 0 ? -1 : (${a} >>> 0) / (${b} >>> 0)`),
  rem: alu((a, b) => `${b} === 0 ? ${a} : ${a} % ${b}`),
  remu: alu((a, b) => `${b} === 0 ? ${a} : (${a} >>> 0) % (${b} >>> 0)`),
  sh1add: alu((a, b) => `(${a} << 1) + ${b}`),
  sh2add: alu((a, b) => `(${a} << 2) + ${b}`),
  sh3add: alu((a, b) => `(${a} << 3) + ${b}`),
  andn: alu((a, b) => `${a} & ~${b}`),
  orn: alu((a, b) => `${a} | ~${b}`),
  xnor: alu((a, b) => `~(${a} ^ ${b})`),
  min: alu((a, b) => `Math.min(${a}, ${b})`),
  max: alu((a, b) => `Math.max(${a}, ${b})`),
  minu: alu((a, b) => `Math.min(${a} >>> 0, ${b} >>> 0)`),
  maxu: alu((a, b) => `Math.max(${a} >>> 0, ${b} >>> 0)`),
  rol: alu((a, b) => `(${a} << ${b}) | (${a} >>> -${b})`),
  ror: alu((a, b) => `(${a} >>> ${b}) | (${a} << -${b})`),
  rori: alu((a, _, k) => `(${a} >>> ${k.imm}) | (${a} << (32 - ${k.imm}))`),
  bclr: alu((a, b) => `${a} & ~(1 << ${b})`),
  bset: alu((a, b) => `${a} | (1 << ${b})`),
  binv: alu((a, b) => `${a} ^ (1 << ${b})`),
  bext: alu((a, b) => `(${a} >>> ${b}) & 1`),
  bclri: alu((a, _, k) => `${a} & ~(1 << ${k.imm})`),
  bseti: alu((a, _, k) => `${a} | (1 << ${k.imm})`),
  binvi: alu((a, _, k) => `${a} ^ (1 << ${k.imm})`),
  bexti: alu((a, _, k) => `(${a} >>> ${k.imm}) & 1`),
  pack: alu((a, b) => `(${a} & 65535) | (${b} << 16)`),
  packh: alu((a, b) => `(${a} & 255) | ((${b} & 255) << 8)`),
  clz: alu((a) => `Math.clz32(${a})`),
  ctz: alu((a) => `B.ctz(${a})`),
  cpop: alu((a) => `B.cpop(${a})`),
  "sext.b": alu((a) => `(${a} << 24) >> 24`),
  "sext.h": alu((a) => `(${a} << 16) >> 16`),
  "orc.b": alu((a) => `B.orcb(${a})`),
  rev8: alu((a) => `B.rev8(${a})`),
  brev8: alu((a) => `B.brev8(${a})`),
  zip: alu((a) => `B.zip(${a})`),
  unzip: alu((a) => `B.unzip(${a})`),
  "h3.bextm": alu((a, b, k) => `(${a} >>> ${b}) & ((1 << (${k.imm} >> 8)) - 1)`),
  "h3.bextmi": alu((a, _, k) => `(${a} >>> (${k.imm} & 31)) & ((1 << (${k.imm} >> 8)) - 1)`),
  insb: alu((a, _, k) => `(${X(k.rd)} & ~(255 << (8 * ${k.imm}))) | ((${a} & 255) << (8 * ${k.imm}))`),
  pkbb16: alu((a, b) => `(${a} << 16) | (${b} & 65535)`),
  add64: wide((a, b) => `${a} + ${b}`, (a, b) => `(((${a} + ${b}) >>> 0) < (${a} >>> 0) ? 1 : 0)`),
  sub64: wide((a, b) => `${a} - ${b}`, (a, b) => `((${a} >>> 0) < (${b} >>> 0) ? -1 : 0)`),
  minw: alu((a, b) => `Math.min(${a}, ${b})`),
  maxw: alu((a, b) => `Math.max(${a}, ${b})`),
  "th.addsl": alu((a, b, k) => `${a} + (${b} << ${k.imm})`),
  "th.mula": own((a, b, d) => `${d} + Math.imul(${a}, ${b})`),
  "th.muls": own((a, b, d) => `${d} - Math.imul(${a}, ${b})`),
  "th.mulah": own((a, b, d) => `${d} + Math.imul((${a} << 16) >> 16, (${b} << 16) >> 16)`),
  "th.mulsh": own((a, b, d) => `${d} - Math.imul((${a} << 16) >> 16, (${b} << 16) >> 16)`),
  "th.mveqz": own((a, b, d) => `${b} === 0 ? ${a} : ${d}`),
  "th.mvnez": own((a, b, d) => `${b} !== 0 ? ${a} : ${d}`),
  "th.ff0": alu((a) => `Math.clz32(~${a})`),
  "th.tstnbz": alu((a) => `B.zeroBytes(${a})`),
  "th.ext": alu((a, _, k) => `B.field(${a}, ${k.imm}, true)`),
  "th.extu": alu((a, _, k) => `B.field(${a}, ${k.imm}, false)`),
  fence: () => "",
  fadd: f((a, b, k) => `F.arithmetic(c, "+", ${a}, ${b}, ${k.imm})`),
  fsub: f((a, b, k) => `F.arithmetic(c, "-", ${a}, ${b}, ${k.imm})`),
  fmul: f((a, b, k) => `F.arithmetic(c, "*", ${a}, ${b}, ${k.imm})`),
  fdiv: f((a, b, k) => `F.arithmetic(c, "/", ${a}, ${b}, ${k.imm})`),
  fsqrt: f((a, _, k) => `F.squareRoot(c, ${a}, ${k.imm})`),
  fmadd: fused(false, false),
  fmsub: fused(false, true),
  fnmsub: fused(true, false),
  fnmadd: fused(true, true),
  fsgnj: f((a, b) => `(${a} & 2147483647) | (${b} & -2147483648)`),
  fsgnjn: f((a, b) => `(${a} & 2147483647) | (~${b} & -2147483648)`),
  fsgnjx: f((a, b) => `${a} ^ (${b} & -2147483648)`),
  fmin: f((a, b) => `F.extreme(c, ${a}, ${b}, false)`),
  fmax: f((a, b) => `F.extreme(c, ${a}, ${b}, true)`),
  feq: compare("feq"),
  flt: compare("flt"),
  fle: compare("fle"),
  "fcvt.w.s": (k) => `${X(k.rd)} = F.toInteger(c, f[${k.rs1}], true, ${k.imm});`,
  "fcvt.wu.s": (k) => `${X(k.rd)} = F.toInteger(c, f[${k.rs1}], false, ${k.imm});`,
  "fcvt.s.w": (k) => `f[${k.rd}] = F.fromInteger(c, ${X(k.rs1)}, true, ${k.imm});`,
  "fcvt.s.wu": (k) => `f[${k.rd}] = F.fromInteger(c, ${X(k.rs1)}, false, ${k.imm});`,
  "fmv.x.w": (k) => `${X(k.rd)} = f[${k.rs1}];`,
  "fmv.w.x": (k) => `f[${k.rd}] = ${X(k.rs1)};`,
  fclass: (k) => `${X(k.rd)} = F.classify(f[${k.rs1}]);`,
}

export const CONDITION: Record<string, (k: Names) => string> = {
  beq: (k) => `${X(k.rs1)} === ${X(k.rs2)}`,
  bne: (k) => `${X(k.rs1)} !== ${X(k.rs2)}`,
  blt: (k) => `${X(k.rs1)} < ${X(k.rs2)}`,
  bge: (k) => `${X(k.rs1)} >= ${X(k.rs2)}`,
  bltu: (k) => `(${X(k.rs1)} >>> 0) < (${X(k.rs2)} >>> 0)`,
  bgeu: (k) => `(${X(k.rs1)} >>> 0) >= (${X(k.rs2)} >>> 0)`,
}

type Access = { size: 1 | 2 | 4; signed?: boolean; float?: boolean; at: (k: Names) => string; update?: "before" | "after" }
const offset = (k: Names) => `${X(k.rs1)} + ${k.imm}`
const indexed = (k: Names) => `${X(k.rs1)} + (${X(k.rs2)} << ${k.imm})`
const base = (k: Names) => X(k.rs1)

export const LOADS: Record<string, Access> = {
  lb: { size: 1, signed: true, at: offset },
  lh: { size: 2, signed: true, at: offset },
  lw: { size: 4, at: offset },
  lbu: { size: 1, at: offset },
  lhu: { size: 2, at: offset },
  flw: { size: 4, float: true, at: offset },
}
export const STORES: Record<string, Access> = {
  sb: { size: 1, at: offset },
  sh: { size: 2, at: offset },
  sw: { size: 4, at: offset },
  fsw: { size: 4, float: true, at: offset },
}
for (const [suffix, size, signed] of [["b", 1, true], ["h", 2, true], ["w", 4, false], ["bu", 1, false], ["hu", 2, false]] as const) {
  LOADS[`th.lr${suffix}`] = { size, signed, at: indexed }
  LOADS[`th.l${suffix}ia`] = { size, signed, at: base, update: "after" }
  LOADS[`th.l${suffix}ib`] = { size, signed, at: offset, update: "before" }
  if (suffix.length > 1) continue
  STORES[`th.sr${suffix}`] = { size, at: indexed }
  STORES[`th.s${suffix}ia`] = { size, at: base, update: "after" }
  STORES[`th.s${suffix}ib`] = { size, at: offset, update: "before" }
}

export const JUMPS = new Set(["jal", "jalr"])
const FLOAT_TARGET = new Set(["flw", "fadd", "fsub", "fmul", "fdiv", "fsqrt", "fmadd", "fmsub", "fnmsub", "fnmadd", "fsgnj", "fsgnjn", "fsgnjx", "fmin", "fmax", "fcvt.s.w", "fcvt.s.wu", "fmv.w.x"])

/** Register 0 as a destination goes to a spare slot, so the written value is never seen. */
export const SINK = 32
export const constants = (i: RvInsn): Names => ({ rd: String(i.rd === 0 && !FLOAT_TARGET.has(i.op) && !(i.op in STORES) ? SINK : i.rd), rs1: String(i.rs1), rs2: String(i.rs2), rs3: String(i.rs3), imm: i.imm < 0 ? `(${i.imm})` : String(i.imm) })

export const BITS = {
  mulhu(a: number, b: number) {
    const [al, ah, bl, bh] = [a & 0xffff, a >>> 16, b & 0xffff, b >>> 16]
    const mid = al * bh + Math.floor((al * bl) / 65536)
    const other = ah * bl + (mid % 65536)
    return (ah * bh + Math.floor(mid / 65536) + Math.floor(other / 65536)) | 0
  },
  mulh: (a: number, b: number) => (BITS.mulhu(a, b) - (a < 0 ? b : 0) - (b < 0 ? a : 0)) | 0,
  mulhsu: (a: number, b: number) => (BITS.mulhu(a, b) - (a < 0 ? b : 0)) | 0,
  ctz: (a: number) => (a === 0 ? 32 : 31 - Math.clz32(a & -a)),
  cpop(a: number) {
    a -= (a >>> 1) & 0x55555555
    a = (a & 0x33333333) + ((a >>> 2) & 0x33333333)
    return Math.imul((a + (a >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24
  },
  orcb(a: number) {
    let r = 0
    for (let n = 0; n < 32; n += 8) if ((a >>> n) & 255) r |= 255 << n
    return r
  },
  zeroBytes: (a: number) => ~BITS.orcb(a),
  rev8: (a: number) => (a << 24) | ((a & 0xff00) << 8) | ((a >>> 8) & 0xff00) | (a >>> 24),
  brev8(a: number) {
    a = ((a >>> 1) & 0x55555555) | ((a & 0x55555555) << 1)
    a = ((a >>> 2) & 0x33333333) | ((a & 0x33333333) << 2)
    return ((a >>> 4) & 0x0f0f0f0f) | ((a & 0x0f0f0f0f) << 4)
  },
  zip(a: number) {
    let r = 0
    for (let n = 0; n < 16; n++) r |= (((a >>> n) & 1) << (2 * n)) | (((a >>> (n + 16)) & 1) << (2 * n + 1))
    return r
  },
  unzip(a: number) {
    let r = 0
    for (let n = 0; n < 16; n++) r |= (((a >>> (2 * n)) & 1) << n) | (((a >>> (2 * n + 1)) & 1) << (n + 16))
    return r
  },
  field(a: number, range: number, signed: boolean) {
    const high = (range >> 8) & 31
    const low = range & 31
    const up = 31 - high
    return signed ? (a << up) >> (up + low) : (a << up) >>> (up + low)
  },
}

const FLOAT = /^(f(add|sub|mul|div|sqrt|madd|msub|nmsub|nmadd|sgnj|sgnjn|sgnjx|min|max|eq|lt|le|class|cvt|mv)(\.|$)|flw|fsw|c\.f|th\.f[ls]r)/
/** Instructions of the floating-point unit, illegal while mstatus.FS is off. */
export const isFloat = (op: string) => FLOAT.test(op) || LOADS[op]?.float === true || STORES[op]?.float === true
