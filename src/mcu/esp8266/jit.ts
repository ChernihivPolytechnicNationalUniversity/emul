import type { LxCpu } from "./cpu"
import type { Insn } from "./decode"
import { FLASH, FLASH_WINDOW as FLASH_SIZE } from "./soc"

export type LxMemory = { dram: Int32Array; dram16: Uint16Array; dram8: Uint8Array; iram: Int32Array; flash: Int32Array }
export type LxBlock = { run: (c: LxCpu, a: Int32Array, M: LxMemory) => void; cycles: number }
type Line = { i: Insn; op: string; pc: number; at: number; follow: boolean }

export const MAX_BLOCK = 96

const DRAM = 0x3ffe8000
const DRAM_SIZE = 0x18000
const IRAM = 0x40100000
const IRAM_SIZE = 0x10000
const JUMP_CYCLES = 2

const S = (i: Insn) => `a[${i.s}]`
const T = (i: Insn) => `a[${i.t}]`
const PURE: Record<string, (i: Insn) => string> = {
  and: (i) => `a[${i.r}] = ${S(i)} & ${T(i)};`,
  or: (i) => `a[${i.r}] = ${S(i)} | ${T(i)};`,
  xor: (i) => `a[${i.r}] = ${S(i)} ^ ${T(i)};`,
  add: (i) => `a[${i.r}] = ${S(i)} + ${T(i)};`,
  addx2: (i) => `a[${i.r}] = (${S(i)} << 1) + ${T(i)};`,
  addx4: (i) => `a[${i.r}] = (${S(i)} << 2) + ${T(i)};`,
  addx8: (i) => `a[${i.r}] = (${S(i)} << 3) + ${T(i)};`,
  sub: (i) => `a[${i.r}] = ${S(i)} - ${T(i)};`,
  subx2: (i) => `a[${i.r}] = (${S(i)} << 1) - ${T(i)};`,
  subx4: (i) => `a[${i.r}] = (${S(i)} << 2) - ${T(i)};`,
  subx8: (i) => `a[${i.r}] = (${S(i)} << 3) - ${T(i)};`,
  mull: (i) => `a[${i.r}] = Math.imul(${S(i)}, ${T(i)});`,
  mul16u: (i) => `a[${i.r}] = Math.imul(${S(i)} & 65535, ${T(i)} & 65535);`,
  mul16s: (i) => `a[${i.r}] = Math.imul((${S(i)} << 16) >> 16, (${T(i)} << 16) >> 16);`,
  moveqz: (i) => `if (${T(i)} === 0) a[${i.r}] = ${S(i)};`,
  movnez: (i) => `if (${T(i)} !== 0) a[${i.r}] = ${S(i)};`,
  movltz: (i) => `if (${T(i)} < 0) a[${i.r}] = ${S(i)};`,
  movgez: (i) => `if (${T(i)} >= 0) a[${i.r}] = ${S(i)};`,
  movi: (i) => `a[${i.len === 2 ? i.s : i.t}] = ${i.imm};`,
  mov: (i) => `${T(i)} = ${S(i)};`,
  addi: (i) => `a[${i.len === 2 ? i.r : i.t}] = ${S(i)} + ${i.imm};`,
  addmi: (i) => `${T(i)} = ${S(i)} + ${i.imm};`,
  neg: (i) => `a[${i.r}] = -${T(i)};`,
  abs: (i) => `a[${i.r}] = Math.abs(${T(i)});`,
  extui: (i) => `a[${i.r}] = (${T(i)} >>> ${i.imm & 31}) & ${2 ** (i.imm >> 8) - 1};`,
  slli: (i) => `a[${i.r}] = ${i.imm === 32 ? "0" : `${S(i)} << ${i.imm}`};`,
  srai: (i) => `a[${i.r}] = ${T(i)} >> ${i.imm};`,
  srli: (i) => `a[${i.r}] = ${T(i)} >>> ${i.imm};`,
  sra: (i) => `a[${i.r}] = ${T(i)} >> (c.sar > 31 ? 31 : c.sar);`,
  ssr: (i) => `c.sar = ${S(i)} & 31;`,
  ssl: (i) => `c.sar = 32 - (${S(i)} & 31);`,
  ssa8l: (i) => `c.sar = (${S(i)} & 3) << 3;`,
  ssa8b: (i) => `c.sar = 32 - ((${S(i)} & 3) << 3);`,
  ssai: (i) => `c.sar = ${i.imm};`,
  nsau: (i) => `${T(i)} = Math.clz32(${S(i)});`,
  ...Object.fromEntries(["memw", "extw", "isync", "rsync", "esync", "dsync", "excw", "nop"].map((op) => [op, () => ""])),
}
const CONDITION: Record<string, (i: Insn) => string> = {
  bnone: (i) => `(${S(i)} & ${T(i)}) === 0`,
  bany: (i) => `(${S(i)} & ${T(i)}) !== 0`,
  ball: (i) => `(~${S(i)} & ${T(i)}) === 0`,
  bnall: (i) => `(~${S(i)} & ${T(i)}) !== 0`,
  beq: (i) => `${S(i)} === ${T(i)}`,
  bne: (i) => `${S(i)} !== ${T(i)}`,
  blt: (i) => `${S(i)} < ${T(i)}`,
  bge: (i) => `${S(i)} >= ${T(i)}`,
  bltu: (i) => `${S(i)} >>> 0 < ${T(i)} >>> 0`,
  bgeu: (i) => `${S(i)} >>> 0 >= ${T(i)} >>> 0`,
  bbc: (i) => `((${S(i)} >>> (${T(i)} & 31)) & 1) === 0`,
  bbs: (i) => `((${S(i)} >>> (${T(i)} & 31)) & 1) !== 0`,
  beqi: (i) => `${S(i)} === ${i.t}`,
  bnei: (i) => `${S(i)} !== ${i.t}`,
  blti: (i) => `${S(i)} < ${i.t}`,
  bgei: (i) => `${S(i)} >= ${i.t}`,
  bltui: (i) => `${S(i)} >>> 0 < ${i.t >>> 0}`,
  bgeui: (i) => `${S(i)} >>> 0 >= ${i.t >>> 0}`,
  bbci: (i) => `(${S(i)} & ${1 << (i.t & 31)}) === 0`,
  bbsi: (i) => `(${S(i)} & ${1 << (i.t & 31)}) !== 0`,
  beqz: (i) => `${S(i)} === 0`,
  bnez: (i) => `${S(i)} !== 0`,
  bltz: (i) => `${S(i)} < 0`,
  bgez: (i) => `${S(i)} >= 0`,
}
const LOADS: Record<string, 1 | 2 | 4> = { l8ui: 1, l16ui: 2, l16si: 2, l32i: 4, l32r: 4 }
const STORES: Record<string, 1 | 2 | 4> = { s8i: 1, s16i: 2, s32i: 4 }
const LEAVES = new Set(["j", "jx", "ret", "call0", "callx0"])

const plain = (op: string) => (op.endsWith(".n") ? op.slice(0, -2) : op)

export function compileBlock(start: number, decodeAt: (pc: number) => Insn | null, end: number, stops: ReadonlySet<number> | null = null): LxBlock | null {
  const line: Line[] = []
  const calls: number[] = []
  const seen = new Set<number>()
  let at = 0
  for (let pc = start; line.length < MAX_BLOCK && !seen.has(pc); ) {
    if ((pc >= end && start < FLASH) || (pc !== start && stops?.has(pc))) break
    const i = decodeAt(pc)
    if (!i) break
    const op = plain(i.op)
    if (!(op in PURE || op in CONDITION || op in LOADS || op in STORES || LEAVES.has(op))) break
    seen.add(pc)
    const here: Line = { i, op, pc, at: at++, follow: false }
    line.push(here)
    if (!LEAVES.has(op)) {
      pc += i.len
      continue
    }
    const to = op === "call0" ? i.imm : op === "j" ? i.imm : op === "ret" ? calls.pop() : undefined
    if (to === undefined || start < FLASH || to < FLASH || seen.has(to) || line.length >= MAX_BLOCK) break
    if (op === "call0") calls.push(pc + i.len)
    here.follow = true
    at += JUMP_CYCLES
    pc = to
  }
  if (!line.length) return null
  const n = line.length
  const last = line[n - 1]
  last.follow = false
  const loops = !stops?.has(start) && line.some(({ i, op, follow }) => (op in CONDITION || (op === "j" && !follow)) && i.imm === start)
  const span = last.at

  const leave = (k: number, to: string, extra: number) => `c.cycles = y + ${line[k].at + 1 + extra}; c.instructions = n + ${k + 1}; c.pc = ${to}; return;`
  const taken = (k: number, target: number) =>
    target === start && loops ? `y += ${line[k].at + 1 + JUMP_CYCLES}; n += ${k + 1}; if (y + ${span} < c.limit) continue; c.cycles = y; c.instructions = n; c.pc = ${start}; return;` : leave(k, String(target), JUMP_CYCLES)
  const sync = (k: number, pc: number) => `c.cycles = y + ${line[k].at + 1}; c.instructions = n + ${k + 1}; c.pc = ${pc};`

  const body = line.map(({ i, op, pc, follow }, k) => {
    const next = pc + i.len
    if (op in PURE) return PURE[op](i)
    if (op in CONDITION) return `if (${CONDITION[op](i)}) { ${taken(k, i.imm)} }`
    if (op in LOADS) {
      const size = LOADS[op]
      const sign = (v: string) => (op === "l16si" ? `(${v} << 16) >> 16` : v)
      if (op === "l32r") {
        if (i.imm >= FLASH && i.imm < FLASH + FLASH_SIZE) return `${T(i)} = M.flash[${(i.imm - FLASH) >> 2}];`
        if (i.imm >= IRAM && i.imm < IRAM + IRAM_SIZE) return `${T(i)} = M.iram[${(i.imm - IRAM) >> 2}];`
        return `${sync(k, pc)} ${T(i)} = c.bus.read(${i.imm}, 4); c.pc = ${next}; return;`
      }
      const slow = `{ ${sync(k, pc)} ${T(i)} = ${sign(`c.bus.read((${S(i)} + ${i.imm}) >>> 0, ${size})`)}; c.pc = ${next}; return; }`
      const at = `x = (${S(i)} + ${i.imm} - ${DRAM}) | 0;`
      if (size === 1) return `${at} if (x >>> 0 < ${DRAM_SIZE}) ${T(i)} = M.dram8[x]; else ${slow}`
      if (size === 2) return `${at} if (x >>> 0 < ${DRAM_SIZE} && (x & 1) === 0) ${T(i)} = ${sign("M.dram16[x >> 1]")}; else ${slow}`
      return `${at} if ((x & 3) === 0 && x >>> 0 < ${DRAM_SIZE}) ${T(i)} = M.dram[x >> 2]; else if ((x & 3) === 0 && (x - ${FLASH - DRAM}) >>> 0 < ${FLASH_SIZE}) ${T(i)} = M.flash[(x - ${FLASH - DRAM}) >> 2]; else ${slow}`
    }
    if (op in STORES) {
      const size = STORES[op]
      const view = size === 1 ? "dram8[x]" : size === 2 ? "dram16[x >> 1]" : "dram[x >> 2]"
      return `x = (${S(i)} + ${i.imm} - ${DRAM}) | 0; if (x >>> 0 < ${DRAM_SIZE}${size > 1 ? ` && (x & ${size - 1}) === 0` : ""}) M.${view} = ${T(i)}; else { ${sync(k, pc)} c.bus.write((${S(i)} + ${i.imm}) >>> 0, ${T(i)}, ${size}); c.pc = ${next}; return; }`
    }
    if (follow) return op === "j" ? "" : op === "call0" ? `a[0] = ${next};` : `if (a[0] !== ${line[k + 1].pc}) { ${leave(k, "a[0] >>> 0", JUMP_CYCLES)} }`
    if (op === "j") return taken(k, i.imm)
    if (op === "call0") return `a[0] = ${next}; ${leave(k, String(i.imm), JUMP_CYCLES)}`
    if (op === "callx0") return `x = ${S(i)}; a[0] = ${next}; ${leave(k, "x >>> 0", JUMP_CYCLES)}`
    return leave(k, op === "ret" ? "a[0] >>> 0" : `${S(i)} >>> 0`, JUMP_CYCLES)
  })
  if (!LEAVES.has(last.op)) body.push(leave(n - 1, String(last.pc + last.i.len), 0))
  const code = body.join("\n")
  const source = `let y = c.cycles, n = c.instructions, x = 0;\n${loops ? `for (;;) {\n${code}\n}` : code}`
  const make = new Function(`return function b${start.toString(16)}(c, a, M) {\n${source}\n}`) as () => LxBlock["run"]
  return { run: make(), cycles: span + 1 }
}
