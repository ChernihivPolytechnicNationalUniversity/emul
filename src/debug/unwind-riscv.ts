import { symbolAt } from "@/mcu/elf"
import { decode } from "@/mcu/riscv/decode"
import { trapName } from "@/mcu/riscv/registers"
import { evaluateValue } from "./dwarf/expr"
import type { DebugInfo } from "./info"
import type { MemorySnapshot } from "./memory"
import type { RiscvRegisters } from "./protocol"
import { ctx, MAX_FRAMES, pushFrames, type RegHome, type StackFrame } from "./unwind"

const RA = 1
const SP = 2
const KEPT = [3, 4, 8, 9, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27]
const EVERYTHING = { bitmanip: true, zcmp: true, float: true, thead: true, packed: true }
const PROLOGUE_BYTES = 64
const LABEL_BYTES = 1024
const T0 = 5
const POP_WITHIN = 64
/** From a slot of the SDK's handler chain to what it runs once its handler returns. */
const CHAIN_LINK = 8
const MEPC = 32
const MEPC_CSR = 0x341

type Frame = { cfa: number; saved: Map<number, number> }

function described(info: DebugInfo, mem: MemorySnapshot, lookup: number, r: (number | null)[]): Frame | null {
  const row = info.frames.rowAt(lookup)
  if (!row) return null
  const regOf = (n: number) => r[n] ?? null
  const base = row.cfa.expr ? null : regOf(row.cfa.reg)
  const cfa = row.cfa.expr ? evaluateValue(row.cfa.expr, ctx(regOf, mem)) : base === null ? null : base + row.cfa.offset
  if (cfa === null) return null
  const saved = new Map<number, number>()
  for (const [n, rule] of row.regs) if (rule.kind === "offset" && n < 32) saved.set(n, (cfa + rule.n) >>> 0)
  return { cfa: cfa >>> 0, saved }
}

type Code = { name: string; start: number; end: number }

/** The code around an address: its function, or the assembly under the nearest label. */
function codeAt(info: DebugInfo, pc: number): Code | null {
  const fn = symbolAt(info.symbols.filter((s) => s.type === "func"), pc)
  if (fn && fn.offset < fn.symbol.size) return { name: fn.symbol.name, start: fn.symbol.value, end: fn.symbol.value + fn.symbol.size }
  const labels = info.symbols.filter((s) => !s.local)
  const label = symbolAt(labels, pc)
  if (!label) return null
  const start = label.symbol.value
  const next = labels.find((s) => s.value > start)?.value ?? Infinity
  return { name: label.symbol.name, start, end: Math.min(next, start + LABEL_BYTES) }
}

function* instructions(mem: MemorySnapshot, from: number, to: number) {
  for (let at = from; at < to; ) {
    const b = mem.bytes(at, 4) ?? mem.bytes(at, 2)
    if (!b) return
    const i = decode(b[0] | (b[1] << 8) | ((b[2] ?? 0) << 16) | ((b[3] ?? 0) << 24), at, EVERYTHING)
    yield i
    at += i.len
  }
}

/** Whether the code returns with mret: what it leaves is an interrupted program, not a caller. */
function handlesTraps(mem: MemorySnapshot, code: Code | null) {
  if (code) for (const i of instructions(mem, code.start, code.end)) if (i.op === "mret") return true
  return false
}

/** The frame of a function without call frame information, from what its code up to here did with the stack. */
function guessed(mem: MemorySnapshot, code: Code | null, lookup: number, sp: number, trap: boolean): Frame & { mepc: number | null } {
  const stores: [number, number][] = []
  let size = 0
  let holder = 0
  for (const i of instructions(mem, code?.start ?? lookup, Math.min(lookup, trap ? Infinity : (code?.start ?? 0) + PROLOGUE_BYTES))) {
    if (i.op === "addi" && i.rd === SP && i.rs1 === SP) {
      if (i.imm > 0 && !trap) break
      size -= i.imm
      if (i.imm > 0) stores.length = 0
    } else if (i.op === "cm.push") {
      size += i.imm
      stores.push([RA, i.imm - 4 * i.rs2])
    } else if (i.op === "sw" && i.rs1 === SP) {
      if (holder && i.rs2 === holder) stores.push([MEPC, i.imm])
      else if (trap || i.rs2 === RA || KEPT.includes(i.rs2)) stores.push([i.rs2, i.imm])
    } else if (!trap && (i.op === "jal" || i.op === "jalr")) break
    if (i.op === "csrrs" && i.imm === MEPC_CSR && i.rs1 === 0) holder = i.rd
    else if (i.rd === holder && i.op !== "sw") holder = 0
  }
  const saved = new Map<number, number>()
  for (const [n, offset] of stores) if (!saved.has(n)) saved.set(n, (sp + offset) >>> 0)
  const mepc = saved.get(MEPC) ?? null
  saved.delete(MEPC)
  return { cfa: (sp + size) >>> 0, saved, mepc }
}

/** The frame the code at a return address is about to pop, as in the SDK's chain of shared interrupt handlers. */
function popping(mem: MemorySnapshot, from: number, sp: number): Frame | null {
  let at = from
  for (let n = 0; n < POP_WITHIN; n++) {
    const [i] = instructions(mem, at, at + 1)
    if (!i) return null
    if (i.op.startsWith("cm.popret")) return { cfa: (sp + i.imm) >>> 0, saved: new Map([[RA, (sp + i.imm - 4 * i.rs2) >>> 0]]) }
    if (i.op === "jal" && i.rd === 0) at = i.imm >>> 0
    else if (i.op === "jal" && i.rd === T0) at += CHAIN_LINK
    else return null
  }
  return null
}

export function unwindRiscv(info: DebugInfo, regs: RiscvRegisters, mem: MemorySnapshot): StackFrame[] {
  const frames: StackFrame[] = []
  let r: (number | null)[] = regs.r.slice(0, 32)
  let rHome: (RegHome | null)[] = r.map((_, reg) => ({ kind: "register", reg }))
  let { pc } = regs
  let interrupted = true
  let interruptedBy: string | null = null
  let traps = 0
  for (let depth = 0; depth < MAX_FRAMES; depth++) {
    const sp = r[SP]
    if (sp === null) break
    const lookup = interrupted ? pc : pc - 1
    const code = codeAt(info, lookup)
    const trap = handlesTraps(mem, code)
    const known = described(info, mem, lookup, r)
    const pop = known || trap || interrupted ? null : popping(mem, pc, sp)
    const guess = known || pop ? null : guessed(mem, code, lookup, sp, trap)
    const frame = known ?? pop ?? guess!
    pushFrames(frames, info, { pc, lookup, cfa: frame.cfa, regs: { r, s: null, rHome, sHome: null }, interruptedBy, name: code?.name })
    if (frame.cfa < sp) break
    const at = frame.saved.get(RA)
    const next: (number | null)[] = new Array(32).fill(null)
    const nextHome: (RegHome | null)[] = new Array(32).fill(null)
    next[0] = 0
    for (let n = 1; n < 32; n++) {
      if (!trap && !KEPT.includes(n)) continue
      const slot = frame.saved.get(n)
      next[n] = slot === undefined ? r[n] : mem.u32(slot)
      nextHome[n] = slot === undefined ? rHome[n] : { kind: "memory", addr: slot }
    }
    next[SP] = frame.cfa
    nextHome[SP] = null
    if (trap) {
      const slot = guess?.mepc ?? null
      const back = slot === null ? (traps ? null : regs.mepc) : mem.u32(slot)
      if (back === null || !codeAt(info, back)) break
      pc = (back & ~1) >>> 0
      interruptedBy = traps++ ? "Interrupt" : trapName(regs.mcause)
    } else {
      const ra: number | null = at === undefined ? (interrupted ? r[RA] : null) : mem.u32(at)
      if (ra === null || ra === 0) break
      const caller = (ra & ~1) - 1
      if (!info.functionAt(caller) && !handlesTraps(mem, codeAt(info, caller)) && !popping(mem, caller + 1, frame.cfa)) break
      pc = (ra & ~1) >>> 0
      interruptedBy = null
    }
    interrupted = trap
    r = next
    rHome = nextHome
  }
  return frames
}
