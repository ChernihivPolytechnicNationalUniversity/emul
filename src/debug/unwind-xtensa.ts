import { symbolAt } from "@/mcu/elf"
import { decode } from "@/mcu/esp8266/decode"
import { TRAP } from "@/mcu/esp8266/rom-exits"
import { evaluateValue } from "./dwarf/expr"
import type { DebugInfo } from "./info"
import type { MemorySnapshot } from "./memory"
import type { XtensaRegisters } from "./protocol"
import { ctx, MAX_FRAMES, pushFrames, type RegHome, type StackFrame } from "./unwind"

const ROM_END = 0x40010000
const RA = 0
const SP = 1
const KEPT = [12, 13, 14, 15]
const LEVEL1 = 4
const EXC = { PC: 0, A0: 16, A2: 20, CAUSE: 76, SIZE: 256 } as const
const CAUSES: Record<number, string> = { 0: "illegal instruction", 2: "fetch error", 4: "interrupt", 6: "division by zero", 9: "unaligned access", 28: "read error", 29: "write error" }
const PROLOGUE_BYTES = 64
const isCode = (addr: number) => addr >= 0x40000000 && addr < 0x40800000

type Frame = { cfa: number; saved: Map<number, number> }

function described(info: DebugInfo, mem: MemorySnapshot, lookup: number, r: (number | null)[]): Frame | null {
  const row = info.frames.rowAt(lookup)
  if (!row) return null
  const regOf = (n: number) => r[n] ?? null
  const base = row.cfa.expr ? null : regOf(row.cfa.reg)
  const cfa = row.cfa.expr ? evaluateValue(row.cfa.expr, ctx(regOf, mem)) : base === null ? null : base + row.cfa.offset
  if (cfa === null) return null
  const saved = new Map<number, number>()
  for (const [n, rule] of row.regs) if (rule.kind === "offset" && n < 16) saved.set(n, (cfa + rule.n) >>> 0)
  return { cfa: cfa >>> 0, saved }
}

function guessed(info: DebugInfo, mem: MemorySnapshot, lookup: number, sp: number): Frame {
  const entry = { cfa: sp, saved: new Map<number, number>() }
  const fn = symbolAt(info.symbols.filter((s) => s.type === "func"), lookup)
  if (!fn) return entry
  const stores: [number, number][] = []
  let size = 0
  for (let at = fn.symbol.value; at < lookup && at < fn.symbol.value + PROLOGUE_BYTES; ) {
    const b = mem.bytes(at, 3)
    if (!b) break
    const i = decode(b[0] | (b[1] << 8) | (b[2] << 16), at)
    if ((i.op === "addi" || i.op === "addmi") && i.t === SP && i.s === SP) {
      if (i.imm > 0) break
      size -= i.imm
    } else if ((i.op === "s32i" || i.op === "s32i.n") && i.s === SP && size && (i.t === RA || KEPT.includes(i.t))) stores.push([i.t, i.imm])
    else if (i.op.startsWith("ret") || i.op.startsWith("call") || i.op === "j" || i.op === "jx") break
    at += i.len
  }
  return { cfa: (sp + size) >>> 0, saved: new Map(stores.map(([n, offset]) => [n, (sp + offset) >>> 0])) }
}

export function unwindXtensa(info: DebugInfo, regs: XtensaRegisters, mem: MemorySnapshot): StackFrame[] {
  const frames: StackFrame[] = []
  let r: (number | null)[] = regs.r.slice(0, 16)
  let rHome: (RegHome | null)[] = r.map((_, reg) => ({ kind: "register", reg }))
  let pc = regs.pc
  let exact = true
  let interruptedBy: string | null = null
  const push = (cfa: number | null, lookup: number) => pushFrames(frames, info, { pc, lookup, cfa, regs: { r, s: null, rHome, sHome: null }, interruptedBy })
  if (pc === regs.vector) {
    push(regs.sp, pc)
    pc = regs.epc1
    interruptedBy = CAUSES[regs.cause] ?? `exception ${regs.cause}`
  }
  for (let depth = 0; depth < MAX_FRAMES; depth++) {
    const sp = r[SP]
    if (sp === null) break
    const lookup = exact ? pc : pc - 1
    const frame = described(info, mem, lookup, r) ?? guessed(info, mem, lookup, sp)
    push(frame.cfa, lookup)
    interruptedBy = null
    const at = frame.saved.get(RA)
    const ra = at === undefined ? (exact ? r[RA] : null) : mem.u32(at)
    if (ra === null || ra === 0 || !isCode(ra)) break

    if (ra === TRAP) {
      const from = frame.cfa
      const word = (offset: number) => mem.u32(from + offset)
      const interrupted = word(EXC.PC)
      if (word(EXC.CAUSE) !== LEVEL1 || interrupted === null || !isCode(interrupted)) break
      const at = (n: number) => from + (n === RA ? EXC.A0 : EXC.A2 + (n - 2) * 4)
      r = r.map((_, n) => (n === SP ? from + EXC.SIZE : mem.u32(at(n))))
      rHome = r.map((v, n) => (n === SP || v === null ? null : { kind: "memory", addr: at(n) }))
      pc = interrupted
      exact = true
      interruptedBy = CAUSES[LEVEL1]
      continue
    }
    if (ra < ROM_END || frame.cfa < sp || (!exact && frame.cfa === sp)) break
    const next: (number | null)[] = new Array(16).fill(null)
    const nextHome: (RegHome | null)[] = new Array(16).fill(null)
    for (const n of KEPT) {
      const slot = frame.saved.get(n)
      next[n] = slot === undefined ? r[n] : mem.u32(slot)
      nextHome[n] = slot === undefined ? rHome[n] : { kind: "memory", addr: slot }
    }
    next[SP] = frame.cfa
    r = next
    rHome = nextHome
    pc = ra
    exact = false
  }
  return frames
}
