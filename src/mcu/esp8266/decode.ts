export type Insn = { op: string; len: 2 | 3; r: number; s: number; t: number; imm: number }

const B4CONST = [-1, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 32, 64, 128, 256]
const B4CONSTU = [32768, 65536, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 32, 64, 128, 256]

const RRR: Record<number, string> = {
  0x01: "and", 0x02: "or", 0x03: "xor", 0x08: "add", 0x09: "addx2", 0x0a: "addx4", 0x0b: "addx8",
  0x0c: "sub", 0x0d: "subx2", 0x0e: "subx4", 0x0f: "subx8", 0x18: "src", 0x1c: "mul16u", 0x1d: "mul16s",
  0x28: "mull", 0x38: "moveqz", 0x39: "movnez", 0x3a: "movltz", 0x3b: "movgez",
}
const LOAD_STORE: Record<number, [string, number]> = {
  0: ["l8ui", 0], 1: ["l16ui", 1], 2: ["l32i", 2], 4: ["s8i", 0], 5: ["s16i", 1], 6: ["s32i", 2], 9: ["l16si", 1],
}
const SYNC: Record<number, string> = { 0: "isync", 1: "rsync", 2: "esync", 3: "dsync", 8: "excw", 12: "memw", 13: "extw", 15: "nop" }
const BRANCH = ["bnone", "beq", "blt", "bltu", "ball", "bbc", "bbci", "bbci", "bany", "bne", "bge", "bgeu", "bnall", "bbs", "bbsi", "bbsi"]

const signed = (v: number, bits: number) => (v << (32 - bits)) >> (32 - bits)

export const instructionLength = (word: number): 2 | 3 => (word & 8 ? 2 : 3)

export function decode(word: number, pc: number): Insn {
  const op0 = word & 15
  const t = (word >>> 4) & 15
  const s = (word >>> 8) & 15
  const r = (word >>> 12) & 15
  const len = instructionLength(word)
  const mk = (op: string, imm = 0): Insn => ({ op, len, r, s, t, imm })
  const target = (offset: number) => (pc + 4 + offset) >>> 0
  const imm8 = (word >>> 16) & 255

  switch (op0) {
    case 0:
      return qrst(word, mk)
    case 1:
      return mk("l32r", (((pc + 3) & ~3) + (0xfffc0000 | (((word >>> 8) & 0xffff) << 2))) >>> 0)
    case 2: {
      const ls = LOAD_STORE[r]
      if (ls) return mk(ls[0], imm8 << ls[1])
      if (r === 10) return mk("movi", signed((s << 8) | imm8, 12))
      if (r === 12) return mk("addi", signed(imm8, 8))
      if (r === 13) return mk("addmi", signed(imm8, 8) << 8)
      break
    }
    case 5:
      if ((t & 3) === 0) return mk("call0", ((pc & ~3) + 4 + (signed((word >>> 6) & 0x3ffff, 18) << 2)) >>> 0)
      break
    case 6: {
      const n = t & 3
      const m = t >> 2
      if (n === 0) return mk("j", target(signed((word >>> 6) & 0x3ffff, 18)))
      if (n === 1) return mk(["beqz", "bnez", "bltz", "bgez"][m], target(signed((word >>> 12) & 0xfff, 12)))
      if (n === 2) return { ...mk(["beqi", "bnei", "blti", "bgei"][m], target(signed(imm8, 8))), t: B4CONST[r] }
      if (m >= 2) return { ...mk(m === 2 ? "bltui" : "bgeui", target(signed(imm8, 8))), t: B4CONSTU[r] }
      break
    }
    case 7: {
      const op = BRANCH[r]
      const i = mk(op, target(signed(imm8, 8)))
      if (op === "bbci" || op === "bbsi") i.t = t | ((r & 1) << 4)
      return i
    }
    case 8:
      return mk("l32i.n", r << 2)
    case 9:
      return mk("s32i.n", r << 2)
    case 10:
      return mk("add.n")
    case 11:
      return mk("addi.n", t === 0 ? -1 : t)
    case 12: {
      if (t < 8) {
        const v = ((t & 7) << 4) | r
        return mk("movi.n", v >= 96 ? v - 128 : v)
      }
      return mk(t < 12 ? "beqz.n" : "bnez.n", target(((t & 3) << 4) | r))
    }
    case 13:
      if (r === 0) return mk("mov.n")
      if (r === 15 && t === 0) return mk("ret.n")
      if (r === 15 && t === 2) return mk("break.n")
      if (r === 15 && t === 3) return mk("nop.n")
      break
  }
  return mk("ill")
}

function qrst(word: number, mk: (op: string, imm?: number) => Insn): Insn {
  const t = (word >>> 4) & 15
  const s = (word >>> 8) & 15
  const r = (word >>> 12) & 15
  const op1 = (word >>> 16) & 15
  const op2 = (word >>> 20) & 15
  if (op1 === 4 || op1 === 5) return mk("extui", s | ((op1 & 1) << 4) | ((op2 + 1) << 8))
  const plain = RRR[(op1 << 4) | op2]
  if (plain) return mk(plain)
  const sr = (r << 4) | s
  switch ((op1 << 4) | op2) {
    case 0x00:
      if (r === 0) {
        if (t === 8) return mk("ret")
        if (t === 10) return mk("jx")
        if (t === 12) return mk("callx0")
      }
      if (r === 2 && s === 0 && SYNC[t]) return mk(SYNC[t])
      if (r === 3 && t === 0 && s === 0) return mk("rfe")
      if (r === 3 && t === 1) return mk("rfi", s)
      if (r === 4) return mk("break")
      if (r === 5 && s === 0 && t === 0) return mk("syscall")
      if (r === 6) return mk("rsil", s)
      if (r === 7 && t === 0) return mk("waiti", s)
      break
    case 0x04:
      if (r === 0) return mk("ssr")
      if (r === 1) return mk("ssl")
      if (r === 2) return mk("ssa8l")
      if (r === 3) return mk("ssa8b")
      if (r === 4) return mk("ssai", s | ((t & 1) << 4))
      if (r === 14) return mk("nsa")
      if (r === 15) return mk("nsau")
      break
    case 0x06:
      if (s === 0) return mk("neg")
      if (s === 1) return mk("abs")
      break
    case 0x10:
    case 0x11:
      return mk("slli", 32 - (t | ((op2 & 1) << 4)))
    case 0x12:
    case 0x13:
      return mk("srai", s | ((op2 & 1) << 4))
    case 0x14:
      return mk("srli", s)
    case 0x16:
      return mk("xsr", sr)
    case 0x19:
      return mk("srl")
    case 0x1a:
      return mk("sll")
    case 0x1b:
      return mk("sra")
    case 0x30:
      return mk("rsr", sr)
    case 0x31:
      return mk("wsr", sr)
  }
  return mk("ill")
}

const A = (n: number) => `a${n}`
const SR: Record<number, string> = {
  3: "sar", 177: "epc1", 178: "epc2", 179: "epc3", 192: "depc", 194: "eps2", 195: "eps3", 209: "excsave1", 210: "excsave2", 211: "excsave3",
  226: "intset", 227: "intclear", 228: "intenable", 230: "ps", 231: "vecbase", 232: "exccause", 234: "ccount", 238: "excvaddr", 240: "ccompare0",
}

export function format(i: Insn): string {
  const hex = (i.imm >>> 0).toString(16)
  switch (i.op) {
    case "l32r": case "call0": case "j":
      return i.op === "l32r" ? `l32r ${A(i.t)}, ${hex}` : `${i.op} ${hex}`
    case "l8ui": case "l16ui": case "l16si": case "l32i": case "s8i": case "s16i": case "s32i": case "l32i.n": case "s32i.n": case "addi": case "addmi":
      return `${i.op} ${A(i.t)}, ${A(i.s)}, ${i.imm}`
    case "movi": return `movi ${A(i.t)}, ${i.imm}`
    case "movi.n": return `movi.n ${A(i.s)}, ${i.imm}`
    case "mov.n": return `mov.n ${A(i.t)}, ${A(i.s)}`
    case "addi.n": return `addi.n ${A(i.r)}, ${A(i.s)}, ${i.imm}`
    case "beqz": case "bnez": case "bltz": case "bgez": case "beqz.n": case "bnez.n":
      return `${i.op} ${A(i.s)}, ${hex}`
    case "beqi": case "bnei": case "blti": case "bgei": case "bltui": case "bgeui": case "bbci": case "bbsi":
      return `${i.op} ${A(i.s)}, ${i.t}, ${hex}`
    case "extui": return `extui ${A(i.r)}, ${A(i.t)}, ${i.imm & 31}, ${i.imm >> 8}`
    case "slli": return `slli ${A(i.r)}, ${A(i.s)}, ${i.imm}`
    case "srai": case "srli": return `${i.op} ${A(i.r)}, ${A(i.t)}, ${i.imm}`
    case "sll": return `sll ${A(i.r)}, ${A(i.s)}`
    case "srl": case "sra": case "neg": case "abs": return `${i.op} ${A(i.r)}, ${A(i.t)}`
    case "ssr": case "ssl": case "ssa8l": case "ssa8b": case "jx": case "callx0": return `${i.op} ${A(i.s)}`
    case "ssai": case "waiti": case "rfi": return `${i.op} ${i.imm}`
    case "rsil": return `rsil ${A(i.t)}, ${i.imm}`
    case "nsa": case "nsau": return `${i.op} ${A(i.t)}, ${A(i.s)}`
    case "rsr": case "wsr": case "xsr": return `${i.op}.${SR[i.imm] ?? i.imm} ${A(i.t)}`
    case "break": return `break ${i.s}, ${i.t}`
    case "break.n": return `break.n ${i.s}`
    case "ill": case "ret": case "ret.n": case "nop": case "nop.n": case "rfe": case "syscall":
    case "isync": case "rsync": case "esync": case "dsync": case "excw": case "memw": case "extw":
      return i.op
  }
  if (BRANCH.includes(i.op)) return `${i.op} ${A(i.s)}, ${A(i.t)}, ${hex}`
  return `${i.op} ${A(i.r)}, ${A(i.s)}, ${A(i.t)}`
}
