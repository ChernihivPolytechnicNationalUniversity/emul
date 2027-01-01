export type RvIsa = { bitmanip?: boolean; zcmp?: boolean; float?: boolean; thead?: boolean; packed?: boolean }

export type RvInsn = { op: string; rd: number; rs1: number; rs2: number; rs3: number; imm: number; len: 2 | 4; aq?: number; upper?: number }

const insn = (op: string, len: 2 | 4, f: Partial<RvInsn> = {}): RvInsn => ({ op, rd: 0, rs1: 0, rs2: 0, rs3: 0, imm: 0, len, ...f })
const illegal = (w: number, len: 2 | 4) => insn("illegal", len, { imm: w })
const bits = (w: number, hi: number, lo: number) => (w >>> lo) & (2 ** (hi - lo + 1) - 1)
const sext = (v: number, width: number) => (v << (32 - width)) >> (32 - width)

const BRANCH = ["beq", "bne", null, null, "blt", "bge", "bltu", "bgeu"]
const LOAD = ["lb", "lh", "lw", null, "lbu", "lhu", null, null]
const STORE = ["sb", "sh", "sw"]
const ALU = ["add", "sll", "slt", "sltu", "xor", "srl", "or", "and"]
const MULDIV = ["mul", "mulh", "mulhsu", "mulhu", "div", "divu", "rem", "remu"]
const CSR = [null, "csrrw", "csrrs", "csrrc", null, "csrrwi", "csrrsi", "csrrci"]
const AMO: Record<number, string> = { 0: "amoadd", 1: "amoswap", 2: "lr", 3: "sc", 4: "amoxor", 8: "amoor", 12: "amoand", 16: "amomin", 20: "amomax", 24: "amominu", 28: "amomaxu" }
const ZB: Record<string, string> = {
  "10:2": "sh1add", "10:4": "sh2add", "10:6": "sh3add",
  "20:4": "xnor", "20:6": "orn", "20:7": "andn",
  "05:4": "min", "05:5": "minu", "05:6": "max", "05:7": "maxu",
  "30:1": "rol", "30:5": "ror",
  "24:1": "bclr", "24:5": "bext", "34:1": "binv", "14:1": "bset",
  "04:4": "pack", "04:7": "packh",
}
const COUNT = ["clz", "ctz", "cpop", null, "sext.b", "sext.h"]
const FLOAT: Record<number, string> = { 0x00: "fadd", 0x04: "fsub", 0x08: "fmul", 0x0c: "fdiv" }
const SIGN = ["fsgnj", "fsgnjn", "fsgnjx"]
const COMPARE = ["fle", "flt", "feq"]
const FUSED: Record<number, string> = { 0x43: "fmadd", 0x47: "fmsub", 0x4b: "fnmsub", 0x4f: "fnmadd" }

function shiftImmediate(w: number, isa: RvIsa): string | null {
  const f3 = bits(w, 14, 12)
  const f7 = w >>> 25
  const rs2 = bits(w, 24, 20)
  if (f3 === 1) {
    if (f7 === 0) return "slli"
    if (!isa.bitmanip) return null
    if (f7 === 0x30) return COUNT[rs2] ?? null
    if (f7 === 0x24) return "bclri"
    if (f7 === 0x14) return "bseti"
    if (f7 === 0x34) return "binvi"
    return f7 === 0x04 && rs2 === 15 ? "zip" : null
  }
  if (f7 === 0) return "srli"
  if (f7 === 0x20) return "srai"
  if (!isa.bitmanip) return null
  if (f7 === 0x30) return "rori"
  if (f7 === 0x24) return "bexti"
  if (f7 === 0x14 && rs2 === 7) return "orc.b"
  if (f7 === 0x34 && rs2 === 24) return "rev8"
  if (f7 === 0x34 && rs2 === 7) return "brev8"
  return f7 === 0x04 && rs2 === 15 ? "unzip" : null
}

const T_INDEXED: Record<number, string> = { 0: "b", 4: "h", 8: "w", 16: "bu", 20: "hu" }
const T_UPDATE: Record<number, [string, boolean]> = { 1: ["b", false], 3: ["b", true], 5: ["h", false], 7: ["h", true], 9: ["w", false], 11: ["w", true], 17: ["bu", false], 19: ["bu", true], 21: ["hu", false], 23: ["hu", true] }

function thead(w: number, f: Partial<RvInsn>): RvInsn {
  const f3 = bits(w, 14, 12)
  const f7 = w >>> 25
  const by = f7 & 3
  if (f3 === 0) return insn("th.cache", 4, f)
  if (f3 === 1) {
    if (f7 < 4) return insn("th.addsl", 4, { ...f, imm: by })
    if (f7 >> 1 === 4) return insn("rori", 4, { ...f, imm: f.rs2 })
    const op = ({ 0x10: "th.mula", 0x11: "th.muls", 0x14: "th.mulah", 0x15: "th.mulsh", 0x20: "th.mveqz", 0x21: "th.mvnez", 0x41: "rev8", 0x42: "th.ff0", 0x43: "clz", 0x40: "th.tstnbz", 0x44: "bexti", 0x45: "bexti" } as Record<number, string>)[f7]
    return op ? insn(op, 4, { ...f, imm: f.rs2 }) : illegal(w, 4)
  }
  if (f3 === 2 || f3 === 3) return insn(f3 === 2 ? "th.ext" : "th.extu", 4, { ...f, imm: (bits(w, 31, 26) << 8) | bits(w, 25, 20) })
  if (f3 === 4 || f3 === 5) {
    const kind = f7 >> 2
    const way = f3 === 4 ? "th.l" : "th.s"
    if (kind in T_INDEXED) return insn(`${way}r${T_INDEXED[kind]}`, 4, { ...f, imm: by })
    const update = T_UPDATE[kind]
    if (update) return insn(`${way}${update[0]}i${update[1] ? "a" : "b"}`, 4, { ...f, imm: sext(f.rs2!, 5) << by })
  }
  return illegal(w, 4)
}

const PACKED: Record<string, string> = { "07:1": "pkbb16", "60:1": "add64", "61:1": "sub64", "78:0": "minw", "79:0": "maxw" }

/** The packed-SIMD proposal 0.9 (P-ext-proposal), as far as the compiler of the Bouffalo SDK uses it. */
function packed(w: number, f: Partial<RvInsn>): RvInsn {
  const f3 = bits(w, 14, 12)
  const f7 = w >>> 25
  if (f7 === 0x56 && f3 === 0 && f.rs2! < 4) return insn("insb", 4, { ...f, imm: f.rs2 })
  const op = PACKED[`${f7.toString(16).padStart(2, "0")}:${f3}`]
  return op ? insn(op, 4, f) : illegal(w, 4)
}

function decodeFloat(w: number, f: Partial<RvInsn>): RvInsn {
  const f7 = w >>> 25
  const f3 = bits(w, 14, 12)
  const rs2 = f.rs2!
  if (f7 in FLOAT) return insn(FLOAT[f7], 4, { ...f, imm: f3 })
  if (f7 === 0x2c) return insn("fsqrt", 4, { ...f, imm: f3 })
  if (f7 === 0x10 && f3 < 3) return insn(SIGN[f3], 4, f)
  if (f7 === 0x14 && f3 < 2) return insn(f3 ? "fmax" : "fmin", 4, f)
  if (f7 === 0x50 && f3 < 3) return insn(COMPARE[f3], 4, f)
  if (f7 === 0x60 && rs2 < 2) return insn(rs2 ? "fcvt.wu.s" : "fcvt.w.s", 4, { ...f, imm: f3 })
  if (f7 === 0x68 && rs2 < 2) return insn(rs2 ? "fcvt.s.wu" : "fcvt.s.w", 4, { ...f, imm: f3 })
  if (f7 === 0x70 && rs2 === 0 && f3 === 0) return insn("fmv.x.w", 4, f)
  if (f7 === 0x70 && rs2 === 0 && f3 === 1) return insn("fclass", 4, f)
  if (f7 === 0x78 && rs2 === 0 && f3 === 0) return insn("fmv.w.x", 4, f)
  return illegal(w, 4)
}

function decodeWide(w: number, pc: number, isa: RvIsa): RvInsn {
  const f3 = bits(w, 14, 12)
  const f7 = w >>> 25
  const f = { rd: bits(w, 11, 7), rs1: bits(w, 19, 15), rs2: bits(w, 24, 20) }
  const immI = w >> 20
  switch (w & 0x7f) {
    case 0x37: return insn("lui", 4, { rd: f.rd, imm: (w & 0xfffff000) | 0 })
    case 0x17: return insn("lui", 4, { rd: f.rd, imm: (pc + (w & 0xfffff000)) | 0, upper: w >>> 12 })
    case 0x6f: {
      const off = ((w >> 31) << 20) | (bits(w, 19, 12) << 12) | (bits(w, 20, 20) << 11) | (bits(w, 30, 21) << 1)
      return insn("jal", 4, { rd: f.rd, imm: (pc + off) >>> 0 })
    }
    case 0x67: return f3 ? illegal(w, 4) : insn("jalr", 4, { rd: f.rd, rs1: f.rs1, imm: immI })
    case 0x63: {
      const op = BRANCH[f3]
      const off = ((w >> 31) << 12) | (bits(w, 7, 7) << 11) | (bits(w, 30, 25) << 5) | (bits(w, 11, 8) << 1)
      return op ? insn(op, 4, { rs1: f.rs1, rs2: f.rs2, imm: (pc + off) >>> 0 }) : illegal(w, 4)
    }
    case 0x03: {
      const op = LOAD[f3]
      return op ? insn(op, 4, { rd: f.rd, rs1: f.rs1, imm: immI }) : illegal(w, 4)
    }
    case 0x23: {
      const op = STORE[f3]
      return op ? insn(op, 4, { rs1: f.rs1, rs2: f.rs2, imm: (w >> 25 << 5) | f.rd }) : illegal(w, 4)
    }
    case 0x13: {
      if (f3 === 1 || f3 === 5) {
        const op = shiftImmediate(w, isa)
        return op ? insn(op, 4, { rd: f.rd, rs1: f.rs1, imm: f.rs2 }) : illegal(w, 4)
      }
      return insn(f3 === 3 ? "sltiu" : `${ALU[f3]}i`, 4, { rd: f.rd, rs1: f.rs1, imm: immI })
    }
    case 0x33: {
      if (isa.zcmp && f7 === 0 && f3 === 2 && !f.rd && !f.rs1 && f.rs2 < 2) return insn(f.rs2 ? "h3.unblock" : "h3.block", 4)
      if (f7 === 0) return insn(ALU[f3], 4, f)
      if (f7 === 1) return insn(MULDIV[f3], 4, f)
      if (f7 === 0x20 && (f3 === 0 || f3 === 5)) return insn(f3 ? "sra" : "sub", 4, f)
      const op = isa.bitmanip ? ZB[`${f7.toString(16).padStart(2, "0")}:${f3}`] : undefined
      return op ? insn(op, 4, f) : illegal(w, 4)
    }
    case 0x0f: return f3 === 1 ? insn("fence.i", 4) : f3 === 0 ? insn("fence", 4) : illegal(w, 4)
    case 0x2f: {
      const op = f3 === 2 ? AMO[f7 >> 2] : undefined
      return op ? insn(op, 4, { ...f, aq: f7 & 3 }) : illegal(w, 4)
    }
    case 0x73: {
      if (f3 === 0) {
        if (w === 0x73) return insn("ecall", 4)
        if (w === 0x100073) return insn("ebreak", 4)
        if (w === 0x30200073) return insn("mret", 4)
        if (w === 0x10500073) return insn("wfi", 4)
        return illegal(w, 4)
      }
      const op = CSR[f3]
      return op ? insn(op, 4, { rd: f.rd, rs1: f.rs1, imm: w >>> 20 }) : illegal(w, 4)
    }
    case 0x07: return isa.float && f3 === 2 ? insn("flw", 4, { rd: f.rd, rs1: f.rs1, imm: immI }) : illegal(w, 4)
    case 0x27: return isa.float && f3 === 2 ? insn("fsw", 4, { rs1: f.rs1, rs2: f.rs2, imm: (w >> 25 << 5) | f.rd }) : illegal(w, 4)
    case 0x43: case 0x47: case 0x4b: case 0x4f:
      return isa.float && (f7 & 3) === 0 ? insn(FUSED[w & 0x7f], 4, { ...f, rs3: w >>> 27, imm: f3 }) : illegal(w, 4)
    case 0x53: return isa.float ? decodeFloat(w, f) : illegal(w, 4)
    case 0x77: return isa.packed ? packed(w, f) : illegal(w, 4)
    case 0x0b:
      if (isa.thead) return thead(w, f)
      if (isa.zcmp && (f3 === 0 || f3 === 4) && f7 >> 5 === 0) return insn(f3 ? "h3.bextmi" : "h3.bextm", 4, { ...f, imm: ((bits(w, 28, 26) + 1) << 8) | f.rs2 })
  }
  return illegal(w, 4)
}

const c3 = (w: number, lo: number) => 8 + bits(w, lo + 2, lo)

function quadrant0(w: number, isa: RvIsa): RvInsn {
  const rd = c3(w, 2)
  const rs1 = c3(w, 7)
  const word = (bits(w, 12, 10) << 3) | (bits(w, 6, 6) << 2) | (bits(w, 5, 5) << 6)
  switch (w >> 13) {
    case 0: {
      const imm = (bits(w, 10, 7) << 6) | (bits(w, 12, 11) << 4) | (bits(w, 5, 5) << 3) | (bits(w, 6, 6) << 2)
      return imm ? insn("addi", 2, { rd, rs1: 2, imm }) : illegal(w, 2)
    }
    case 2: return insn("lw", 2, { rd, rs1, imm: word })
    case 3: return isa.float ? insn("flw", 2, { rd, rs1, imm: word }) : illegal(w, 2)
    case 4: {
      if (!isa.zcmp) return illegal(w, 2)
      const byte = (bits(w, 5, 5) << 1) | bits(w, 6, 6)
      const half = bits(w, 5, 5) << 1
      switch (bits(w, 12, 10)) {
        case 0: return insn("lbu", 2, { rd, rs1, imm: byte })
        case 1: return insn(bits(w, 6, 6) ? "lh" : "lhu", 2, { rd, rs1, imm: half })
        case 2: return insn("sb", 2, { rs2: rd, rs1, imm: byte })
        case 3: return bits(w, 6, 6) ? illegal(w, 2) : insn("sh", 2, { rs2: rd, rs1, imm: half })
      }
      return illegal(w, 2)
    }
    case 6: return insn("sw", 2, { rs2: rd, rs1, imm: word })
    case 7: return isa.float ? insn("fsw", 2, { rs2: rd, rs1, imm: word }) : illegal(w, 2)
  }
  return illegal(w, 2)
}

function quadrant1(w: number, pc: number, isa: RvIsa): RvInsn {
  const rd = bits(w, 11, 7)
  const imm = sext((bits(w, 12, 12) << 5) | bits(w, 6, 2), 6)
  const r = c3(w, 7)
  const jump = () => {
    const off = sext((bits(w, 12, 12) << 11) | (bits(w, 11, 11) << 4) | (bits(w, 10, 9) << 8) | (bits(w, 8, 8) << 10) | (bits(w, 7, 7) << 6) | (bits(w, 6, 6) << 7) | (bits(w, 5, 3) << 1) | (bits(w, 2, 2) << 5), 12)
    return (pc + off) >>> 0
  }
  const branch = () => {
    const off = sext((bits(w, 12, 12) << 8) | (bits(w, 11, 10) << 3) | (bits(w, 6, 5) << 6) | (bits(w, 4, 3) << 1) | (bits(w, 2, 2) << 5), 9)
    return (pc + off) >>> 0
  }
  switch (w >> 13) {
    case 0: return insn("addi", 2, { rd, rs1: rd, imm })
    case 1: return insn("jal", 2, { rd: 1, imm: jump() })
    case 2: return insn("addi", 2, { rd, rs1: 0, imm })
    case 3: {
      if (!imm) return illegal(w, 2)
      if (rd === 2) return insn("addi", 2, { rd: 2, rs1: 2, imm: sext((bits(w, 12, 12) << 9) | (bits(w, 6, 6) << 4) | (bits(w, 5, 5) << 6) | (bits(w, 4, 3) << 7) | (bits(w, 2, 2) << 5), 10) })
      return insn("lui", 2, { rd, imm: imm << 12 })
    }
    case 4: {
      const kind = bits(w, 11, 10)
      if (kind < 2) return bits(w, 12, 12) ? illegal(w, 2) : insn(kind ? "srai" : "srli", 2, { rd: r, rs1: r, imm: bits(w, 6, 2) })
      if (kind === 2) return insn("andi", 2, { rd: r, rs1: r, imm })
      const f = { rd: r, rs1: r, rs2: c3(w, 2) }
      const sub = bits(w, 6, 5)
      if (!bits(w, 12, 12)) return insn(["sub", "xor", "or", "and"][sub], 2, f)
      if (!isa.zcmp) return illegal(w, 2)
      if (sub === 2) return insn("mul", 2, f)
      if (sub === 3) {
        const one = { rd: r, rs1: r }
        switch (bits(w, 4, 2)) {
          case 0: return insn("andi", 2, { ...one, imm: 255 })
          case 1: return insn("sext.b", 2, one)
          case 2: return insn("pack", 2, one)
          case 3: return insn("sext.h", 2, one)
          case 5: return insn("xori", 2, { ...one, imm: -1 })
        }
      }
      return illegal(w, 2)
    }
    case 5: return insn("jal", 2, { rd: 0, imm: jump() })
    case 6: return insn("beq", 2, { rs1: r, rs2: 0, imm: branch() })
  }
  return insn("bne", 2, { rs1: r, rs2: 0, imm: branch() })
}

export const SAVED = [1, 8, 9, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27]
const MOVE_PAIR: Record<number, string> = { 1: "cm.mvsa01", 3: "cm.mva01s" }
const LIST_OP: Record<number, string> = { 24: "cm.push", 26: "cm.pop", 28: "cm.popretz", 30: "cm.popret" }
const savedRegister = (n: number) => (n < 2 ? 8 + n : 16 + n)

function quadrant2(w: number, isa: RvIsa): RvInsn {
  const rd = bits(w, 11, 7)
  const rs2 = bits(w, 6, 2)
  const top = bits(w, 12, 12)
  const loadAt = (top << 5) | (bits(w, 6, 4) << 2) | (bits(w, 3, 2) << 6)
  const storeAt = (bits(w, 12, 9) << 2) | (bits(w, 8, 7) << 6)
  switch (w >> 13) {
    case 0: return top ? illegal(w, 2) : insn("slli", 2, { rd, rs1: rd, imm: rs2 })
    case 2: return rd ? insn("lw", 2, { rd, rs1: 2, imm: loadAt }) : illegal(w, 2)
    case 3: return isa.float ? insn("flw", 2, { rd, rs1: 2, imm: loadAt }) : illegal(w, 2)
    case 4:
      if (rs2) return top ? insn("add", 2, { rd, rs1: rd, rs2 }) : insn("add", 2, { rd, rs1: 0, rs2 })
      if (!rd) return top ? insn("ebreak", 2) : illegal(w, 2)
      return insn("jalr", 2, { rd: top, rs1: rd })
    case 5: {
      if (!isa.zcmp) return illegal(w, 2)
      const pair = bits(w, 12, 10) === 3 ? MOVE_PAIR[bits(w, 6, 5)] : undefined
      if (pair) return insn(pair, 2, { rs1: savedRegister(bits(w, 9, 7)), rs2: savedRegister(bits(w, 4, 2)) })
      const op = LIST_OP[bits(w, 12, 8)]
      const list = bits(w, 7, 4)
      if (!op || list < 4) return illegal(w, 2)
      const count = list === 15 ? 13 : list - 3
      return insn(op, 2, { rs2: count, imm: ((count * 4 + 15) & ~15) + bits(w, 3, 2) * 16 })
    }
    case 6: return insn("sw", 2, { rs2, rs1: 2, imm: storeAt })
    case 7: return isa.float ? insn("fsw", 2, { rs2, rs1: 2, imm: storeAt }) : illegal(w, 2)
  }
  return illegal(w, 2)
}

export function decode(w: number, pc: number, isa: RvIsa): RvInsn {
  if ((w & 3) === 3) return decodeWide(w, pc, isa)
  const h = w & 0xffff
  return (w & 3) === 0 ? quadrant0(h, isa) : (w & 3) === 1 ? quadrant1(h, pc, isa) : quadrant2(h, isa)
}
