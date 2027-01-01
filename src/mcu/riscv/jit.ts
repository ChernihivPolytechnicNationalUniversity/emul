import type { RvCpu } from "./cpu"
import type { RvInsn } from "./decode"
import * as F from "./float"
import { BITS, CONDITION, constants, isFloat, JUMPS, LOADS, type Names, PURE, STORES } from "./semantics"
import { cyclesOf, predictable, type RvTiming } from "./timing"

export type RvMemory = { fold: number; ram: number; ramBytes: number; flash: number; flashBytes: number; ram8: Uint8Array; ram16: Uint16Array; ram32: Int32Array; flash8: Uint8Array; flash16: Uint16Array; flash32: Int32Array
  /** One mark per halfword of RAM an instruction was decoded from, and what to do when one is written. */
  code?: Uint8Array
  rewritten?: () => void
}
export type RvBlock = { run: (c: RvCpu, x: Int32Array, f: Int32Array, M: RvMemory) => void; cycles: number }
export type RvStep = (c: RvCpu, x: Int32Array, f: Int32Array, M: RvMemory) => void

const MAX_BLOCK = 128
const register = (float: boolean | undefined, n: string) => `${float ? "f" : "x"}[${n}]`
const at = (m: RvMemory, address: string) => (m.fold === -1 ? `(${address}) | 0` : `(${address}) & ${m.fold}`)
const view = (bank: "ram" | "flash", size: number, index: string) => (size === 1 ? `M.${bank}8[${index}]` : size === 2 ? `M.${bank}16[${index} >> 1]` : `M.${bank}32[${index} >> 2]`)
const aligned = (size: number) => (size > 1 ? ` && (a & ${size - 1}) === 0` : "")

function load(op: string, k: Names, m: RvMemory, slow: (body: string) => string) {
  const { size, signed, float, at: address, update } = LOADS[op]
  const to = register(float, k.rd)
  const sign = (v: string) => (signed ? `(${v} << ${32 - size * 8}) >> ${32 - size * 8}` : v)
  const moved = update === "after" ? `x[${k.rs1}] = q + ${k.imm};` : update === "before" ? `x[${k.rs1}] = q;` : ""
  const take = (v: string) => `${to} = ${sign(v)}; ${moved}`
  return `q = (${address(k)}) | 0; a = ${at(m, "q")}; i = (a - ${m.ram}) | 0; if (i >>> 0 < ${m.ramBytes}${aligned(size)}) { ${take(view("ram", size, "i"))} } else { i = (q - ${m.flash | 0}) | 0; if (i >>> 0 < ${m.flashBytes}${aligned(size)}) { ${take(view("flash", size, "i"))} } else { ${slow(take(`c.load(q >>> 0, ${size})`))} } }`
}
function store(op: string, k: Names, m: RvMemory, slow: (body: string) => string) {
  const { size, float, at: address, update } = STORES[op]
  const from = register(float, op.startsWith("th.") ? k.rd : k.rs2)
  const moved = update === "after" ? ` x[${k.rs1}] = q + ${k.imm};` : update === "before" ? ` x[${k.rs1}] = q;` : ""
  const watch = m.code ? ` if (M.code[i >> 1]${size === 4 ? " | M.code[(i >> 1) + 1]" : ""}) { ${slow("M.rewritten();")} }` : ""
  return `q = (${address(k)}) | 0; a = ${at(m, "q")}; i = (a - ${m.ram}) | 0; if (i >>> 0 < ${m.ramBytes}${aligned(size)}) { ${view("ram", size, "i")} = ${from};${moved}${watch} } else { ${slow(`c.store(q >>> 0, ${from}, ${size});${moved}`)} }`
}

export const canCompile = (op: string) => op in PURE || op in CONDITION || op in LOADS || op in STORES || JUMPS.has(op)

const templates = new Map<string, (i: Record<string, number>) => RvStep>()
const FREE: Names = { rd: "rd", rs1: "rs1", rs2: "rs2", rs3: "rs3", imm: "imm" }

/** One instruction on its own, from the same text a block is built of. */
export function compileStep(i: RvInsn, pc: number, m: RvMemory, cycles: number, extra: { taken: number; penalty: number }): RvStep {
  const key = `${i.op} ${m.ram} ${m.fold} ${m.code ? 1 : 0}`
  let make = templates.get(key)
  if (!make) {
    const { op } = i
    const go = "c.pc = next;"
    const plain = (body: string) => body
    const text =
      op in PURE ? `${PURE[op](FREE)} ${go}`
      : op in CONDITION ? `if (${CONDITION[op](FREE)}) { if (back) { if (c.btb !== pc) { c.cycles += penalty; c.btb = pc; } } else c.cycles += penalty; c.cycles += taken; c.pc = imm; } else { if (c.btb === pc) { c.cycles += penalty; c.btb = -1; } ${go} }`
      : op in LOADS ? `${load(op, FREE, m, plain)} ${go}`
      : op in STORES ? `${store(op, FREE, m, plain)} ${go}`
      : op === "jal" ? `x[rd] = next; c.cycles += penalty + taken; c.pc = imm;`
      : `q = (x[rs1] + imm) & -2; x[rd] = next; c.pc = q >>> 0; c.cycles += penalty + c.landing(c.pc);`
    make = new Function("B", "F", `return ({ rd, rs1, rs2, rs3, imm, pc, next, cycles, taken, penalty, back }) => (c, x, f, M) => { let q = 0, a = 0, i = 0; c.cycles += cycles; ${text} }`)(BITS, F) as (i: Record<string, number>) => RvStep
    templates.set(key, make)
  }
  const n = constants(i)
  return make({ rd: Number(n.rd), rs1: i.rs1, rs2: i.rs2, rs3: i.rs3, imm: i.imm, pc, next: pc + i.len, cycles, taken: extra.taken, penalty: extra.penalty, back: predictable(i.imm, pc) ? 1 : 0 })
}

/** Whether a loop only waits: no store, and no register it changes is one it begins with. */
function waits(lines: { i: RvInsn }[]): boolean {
  const written = new Set<string>()
  const carried = new Set<string>()
  for (const { i } of lines) {
    const { op } = i
    const names = constants(i)
    if (op === "jal" || isFloat(op) || op in STORES || (op in LOADS && LOADS[op].update)) {
      if (op !== "jal" || i.rd !== 0) return false
      continue
    }
    const text = op in PURE ? PURE[op](names).split(" = ").slice(1).join(" = ") : op in CONDITION ? CONDITION[op](names) : op in LOADS ? LOADS[op].at(names) : null
    if (text === null) return false
    for (const [name] of text.matchAll(/x\[\d+\]/g)) if (!written.has(name)) carried.add(name)
    if (!(op in CONDITION)) written.add(`x[${names.rd}]`)
  }
  return ![...written].some((name) => carried.has(name))
}

type Line = { i: RvInsn; pc: number; before: number; cost: number; follow: boolean }

export function compileBlock(start: number, decodeAt: (pc: number) => RvInsn | null, landing: (pc: number) => number, m: RvMemory, t: RvTiming, stops: Pick<ReadonlySet<number>, "has"> | null): RvBlock | null {
  const lines: Line[] = []
  const seen = new Set<number>()
  let clock = 0
  let branches = 0
  for (let pc = start; lines.length < MAX_BLOCK && !seen.has(pc) && !(pc !== start && stops?.has(pc)); ) {
    const i = decodeAt(pc)
    if (!i || !canCompile(i.op)) break
    seen.add(pc)
    const cost = cyclesOf(i, JUMPS.has(i.op) ? null : decodeAt(pc + i.len), t)
    const line: Line = { i, pc, before: clock, cost, follow: false }
    lines.push(line)
    clock += cost
    if (i.op in CONDITION) branches++
    if (i.op === "jalr") break
    if (i.op !== "jal") {
      pc += i.len
      continue
    }
    if (seen.has(i.imm) || stops?.has(i.imm) || lines.length >= MAX_BLOCK || !canCompile(decodeAt(i.imm)?.op ?? "")) break
    line.follow = true
    clock += t.jump + landing(i.imm)
    pc = i.imm
  }
  if (!lines.length) return null
  const last = lines[lines.length - 1]
  const span = clock + branches * t.taken
  const turn = stops?.has(start) ? 0 : lines.findLastIndex(({ i, follow }) => !follow && (i.op in CONDITION || i.op === "jal") && i.imm === start) + 1
  const loops = turn > 0
  const count = (k: number) => `c.instructions = n + ${k + 1};`
  const leave = (k: number, to: string | number, extra: number | string = 0) => `c.cycles = y + ${lines[k].before + lines[k].cost} + ${extra}; ${count(k)} c.pc = ${to}; return;`
  const idle = loops && waits(lines.slice(0, turn))
  /** A turn of a waiting loop that touched only memory and steady registers repeats until the limit: the rest of them are counted at once. */
  const skip = idle ? `if (!d && y - s === g) { q = Math.ceil((c.limit - ${span} - y) / g); y += q * g; n += q * (n - u); c.cycles = y; c.instructions = n; c.pc = ${start}; return; } g = y - s; s = y; u = n; d = 0;` : ""
  const go = (k: number, to: number, extra: number) =>
    to === start && loops ? `y += ${lines[k].before + lines[k].cost + extra}; n += ${k + 1}; if (y + ${span} < c.limit) { ${skip} continue; } c.cycles = y; c.instructions = n; c.pc = ${start}; return;` : leave(k, to, extra)
  const firstFloat = lines.findIndex(({ i }) => isFloat(i.op))
  const guard = (k: number) => (k === firstFloat ? `if ((c.mstatus & 24576) === 0) { c.cycles = y + ${lines[k].before + lines[k].cost}; ${count(k)} c.pc = ${lines[k].pc}; c.illegal(); } c.mstatus |= 24576;\n` : "")
  const body = lines.map(({ i, pc, before, cost, follow }, k) => {
    const next = pc + i.len
    const names = constants(i)
    const { op } = i
    if (op in PURE) return guard(k) + PURE[op](names)
    const slow = (text: string) => `c.cycles = y + ${before + cost}; ${count(k)} c.pc = ${pc}; ${text} c.pc = ${next}; return;`
    const read = (text: string) => `c.cycles = y + ${before + cost}; ${count(k)} c.pc = ${pc}; ${idle ? `c.steady = false; ${text} if (!c.steady) d = 1;` : text} if (c.limit <= y + ${span} || c.cycles !== y + ${before + cost}) { c.pc = ${next}; return; }`
    if (op in LOADS) return guard(k) + load(op, names, m, read)
    if (op in STORES) return guard(k) + store(op, names, m, slow)
    if (op in CONDITION) {
      const taken = predictable(i.imm, pc) ? `if (c.btb !== ${pc}) { y += ${t.taken}; c.btb = ${pc}; }` : `y += ${t.taken};`
      return `if (${CONDITION[op](names)}) { ${taken} ${go(k, i.imm, landing(i.imm))} } else if (c.btb === ${pc}) { y += ${t.taken}; c.btb = -1; }`
    }
    if (op === "jal") return `x[${names.rd}] = ${next}; ${follow ? "" : go(k, i.imm, t.jump + landing(i.imm))}`
    return `q = (x[${names.rs1}] + ${names.imm}) & -2; x[${names.rd}] = ${next}; q = q >>> 0; ${leave(k, "q", `${t.jump} + c.landing(q)`)}`
  })
  if (last.follow || !JUMPS.has(last.i.op)) body.push(leave(lines.length - 1, last.follow ? last.i.imm : last.pc + last.i.len, last.follow ? t.jump + landing(last.i.imm) : 0))
  const code = body.join("\n")
  const source = `let y = c.cycles, n = c.instructions, q = 0, a = 0, i = 0${idle ? ", d = 0, g = -1, s = y, u = n" : ""};\n${loops ? `for (;;) {\n${code}\n}` : code}`
  const run = new Function("B", "F", `return function b${start.toString(16)}(c, x, f, M) {\n${source}\n}`)(BITS, F) as RvBlock["run"]
  return { run, cycles: span + 1 }
}
