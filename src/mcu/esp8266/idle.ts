import { SR, type LxCpu } from "./cpu"
import { decode, type Insn } from "./decode"

const DRAM = 0x3ffe8000
const DRAM_SIZE = 0x18000
const IRAM = 0x40100000
const IRAM_END = 0x40110000
const FLASH = 0x40200000
const FLASH_END = 0x40600000
const LONGEST = 6_000
const PRICE = 500
const QUIET_VISITS = 3
const MOST_FAILS = 5
const SHIFT_BY = 104_729
const SHIFT_WITHIN = 200_000
const WORTH = 250
const ROOM = 60_000
const READABLE_SR = new Set<number>([SR.SAR, SR.EPC1, SR.EXCSAVE1, SR.PS, SR.VECBASE, SR.EXCCAUSE, SR.EXCVADDR, SR.INTENABLE])
const WRITABLE_SR = new Set<number>([SR.SAR, SR.EPC1, SR.EXCSAVE1, SR.PS])
const STEADY = new Set([0x3ff00014])

const COMPARE = new Set(["bnone", "bany", "ball", "bnall", "beq", "bne", "blt", "bge", "bltu", "bgeu", "bbc", "bbs"])
const TEST = new Set(["beqi", "bnei", "blti", "bgei", "bltui", "bgeui", "bbci", "bbsi", "beqz", "bnez", "bltz", "bgez"])
const TWO = new Set(["and", "or", "xor", "addx2", "addx4", "addx8", "subx2", "subx4", "subx8", "mull", "mul16u", "mul16s", "src"])
const FROM_T = new Set(["neg", "abs", "extui", "srai", "srli", "srl", "sra"])
const FROM_S = new Set(["slli", "sll"])
const SHIFT = new Set(["ssr", "ssl", "ssa8l", "ssa8b"])
const NOTHING = new Set(["memw", "extw", "isync", "rsync", "esync", "dsync", "excw", "nop", "ssai", "j", "rfe"])
const MOVE: Record<string, (v: number) => boolean> = { moveqz: (v) => v === 0, movnez: (v) => v !== 0, movltz: (v) => v < 0, movgez: (v) => v >= 0 }
const LOADS: Record<string, number> = { l8ui: 1, l16ui: 2, l16si: 2, l32i: 4 }
const STORES: Record<string, number> = { s8i: 1, s16i: 2, s32i: 4 }

export interface IdleHost {
  readonly epoch: () => number
  readonly romState: () => string
  readonly romArguments: (pc: number) => number | undefined
}

type Start = { a: Int32Array; sr: Int32Array; ps: number; sar: number; rom: string; cycles: number; instructions: number; epoch: number }
type Pass = { cycles: number; instructions: number; visits: number; stamps: number[]; epoch: number }

export class IdleLoop {
  enabled = true
  skipped = 0
  reason = ""
  recording = false
  private readonly cpu: LxCpu
  private readonly dram: Int32Array
  private readonly host: IdleHost
  private start: Start | null = null
  private pass: Pass | null = null
  private visits = 0
  private rebase = 1
  private spent = 0
  private won = 0
  private readonly decoded = new Map<number, Insn>()
  private codeEpoch = 0
  private tries = 0
  private fails = 0
  private quiet = 0
  private quietEpoch = -1
  private retryAt = 0
  private readonly timed = new Uint8Array(16)
  private readonly guess = new Set<number>()
  private readonly timedWords = new Set<number>()
  private readonly readPlain = new Set<number>()
  private readonly readTimed = new Set<number>()
  private readonly before = new Map<number, number>()

  constructor(cpu: LxCpu, dram: Int32Array, host: IdleHost) {
    this.cpu = cpu
    this.dram = dram
    this.host = host
  }

  reset() {
    this.recording = false
    this.start = null
    this.pass = null
    this.guess.clear()
    this.retryAt = 0
  }

  visit(event: number, until: number) {
    if (!this.enabled) return
    const { cpu, host } = this
    if (this.recording) {
      if (!this.closes()) {
        if (this.recording && this.visits >= this.rebase) {
          this.rebase *= 2
          this.begin()
        }
        return
      }
    } else if (this.pass) {
      if (this.pass.epoch !== host.epoch()) this.expire()
      else if (++this.visits < this.pass.visits) return
      else this.visits = 0
    }
    if (this.pass) return this.skip(Math.min(event, until))
    if (this.quietEpoch !== host.epoch()) {
      this.quietEpoch = host.epoch()
      this.quiet = 0
    }
    if (++this.quiet < QUIET_VISITS || cpu.cycles < this.retryAt || event - cpu.cycles < ROOM) return
    this.rebase = 1
    this.spent = 0
    if (this.codeEpoch !== cpu.codeEpoch || this.decoded.size > LONGEST) {
      this.codeEpoch = cpu.codeEpoch
      this.decoded.clear()
    }
    this.begin()
  }

  private expire() {
    this.pass = null
    if (this.won < this.spent * WORTH) this.postpone()
    else this.fails = 0
  }

  private skip(limit: number) {
    const { cpu, dram } = this
    const pass = this.pass!
    const times = Math.floor((limit - 1 - cpu.cycles) / pass.cycles)
    if (times <= 0) return
    const cycles = times * pass.cycles
    cpu.cycles += cycles
    cpu.instructions += times * pass.instructions
    this.skipped += cycles
    this.won += cycles
    for (const word of pass.stamps) dram[word] = (dram[word] + cycles) | 0
  }

  private begin() {
    const { cpu, host } = this
    this.start = { a: cpu.a.slice(), sr: cpu.sr.slice(), ps: cpu.ps, sar: cpu.sar, rom: host.romState(), cycles: cpu.cycles, instructions: cpu.instructions, epoch: host.epoch() }
    this.recording = true
    this.visits = 0
    this.timed.fill(0)
    this.timedWords.clear()
    for (const word of this.guess) this.timedWords.add(word)
    this.readPlain.clear()
    this.readTimed.clear()
    this.before.clear()
  }

  private drop(reason: string) {
    this.recording = false
    this.start = null
    this.reason = reason
    this.postpone()
  }
  private postpone() {
    this.retryAt = this.cpu.cycles + this.spent * PRICE * 2 ** this.fails + ((++this.tries * SHIFT_BY) % SHIFT_WITHIN)
    this.fails = Math.min(this.fails + 1, MOST_FAILS)
  }

  private closes(): boolean {
    const { cpu, dram, host } = this
    const from = this.start!
    this.visits++
    if (host.epoch() !== from.epoch) return this.drop("interrupted"), false
    if (cpu.ps !== from.ps || cpu.sar !== from.sar) return false
    for (let i = 0; i < 16; i++) if (cpu.a[i] !== from.a[i]) return false
    if (this.timed.some((t) => t !== 0)) return this.drop("time left in a register"), false
    for (const n of READABLE_SR) if (cpu.sr[n] !== from.sr[n]) return false
    if (host.romState() !== from.rom) return false
    const cycles = cpu.cycles - from.cycles
    const stamps: number[] = []
    for (const [word, old] of this.before) {
      if (!this.timedWords.has(word)) {
        if (dram[word] !== old) return false
        if (this.guess.has(word)) return this.forget(word)
        continue
      }
      if (((dram[word] - old) | 0) !== (cycles | 0)) return false
      if (this.readPlain.has(word)) {
        this.guess.add(word)
        return this.drop("a time stamp read back"), false
      }
      stamps.push(word)
    }
    for (const word of this.readTimed) if (!this.before.has(word)) return this.forget(word)
    this.recording = false
    this.start = null
    this.reason = ""
    this.won = 0
    this.pass = { cycles, instructions: cpu.instructions - from.instructions, visits: this.visits, stamps, epoch: from.epoch }
    this.visits = 0
    return true
  }
  private forget(word: number): false {
    this.guess.delete(word)
    this.drop("a stamp that stands still")
    return false
  }

  rom(pc: number) {
    const args = this.host.romArguments(pc)
    if (args === undefined) return this.drop(`ROM ${pc.toString(16)}`)
    for (let i = 0; i < args; i++) if (this.timed[2 + i]) return this.drop("time passed to the ROM")
    this.timed[0] = this.timed[1] = this.timed[2] = 0
  }
  wrote(addr: number) {
    if (addr < DRAM || addr >= DRAM + DRAM_SIZE) return this.drop(`ROM write ${addr.toString(16)}`)
    const word = (addr - DRAM) >> 2
    this.keep(word)
    this.timedWords.delete(word)
  }

  private keep(word: number) {
    if (!this.before.has(word)) this.before.set(word, this.dram[word])
  }

  run(limit: number, romPage: number) {
    const { cpu, host, decoded } = this
    const { epoch } = this.start!
    while (this.recording && cpu.cycles < limit && !cpu.attention && !cpu.waiting && cpu.pc >>> 16 !== romPage) {
      if (host.epoch() !== epoch) return this.drop("interrupted")
      if (++this.spent > LONGEST) return this.drop("long")
      const { pc } = cpu
      let i = decoded.get(pc)
      if (!i) {
        i = decode(cpu.bus.fetch(pc), pc)
        if (i.op.endsWith(".n")) i.op = i.op.slice(0, -2)
        decoded.set(pc, i)
      }
      const why = this.follow(i)
      if (why) this.drop(why)
      cpu.step()
    }
  }
  private follow(i: Insn): string {
    const { cpu, timed } = this
    const { op, r, s, t, imm } = i
    const set = (reg: number, v: number) => void (timed[reg] = v)
    if (NOTHING.has(op)) return ""
    if (op === "l32r") return imm >= FLASH && imm < FLASH_END ? (set(t, 0), "") : imm >= IRAM && imm < IRAM_END ? (set(t, 0), "") : "literal"
    if (op in LOADS) return this.load((cpu.a[s] + imm) >>> 0, LOADS[op], s, t)
    if (op in STORES) return this.store((cpu.a[s] + imm) >>> 0, STORES[op], s, t)
    if (op === "movi") return set(i.len === 2 ? s : t, 0), ""
    if (op === "mov") return set(t, timed[s]), ""
    if (op === "addi") return set(i.len === 2 ? r : t, timed[s]), ""
    if (op === "addmi") return set(t, timed[s]), ""
    if (op === "add") return timed[s] && timed[t] ? "time added to time" : (set(r, timed[s] | timed[t]), "")
    if (op === "sub") return timed[t] && !timed[s] ? "time subtracted" : (set(r, timed[s] ^ timed[t]), "")
    if (COMPARE.has(op)) return timed[s] || timed[t] ? "a branch on time" : ""
    if (TEST.has(op)) return timed[s] ? "a branch on time" : ""
    if (op in MOVE) {
      if (timed[t]) return "a move on time"
      if (MOVE[op](cpu.a[t])) set(r, timed[s])
      return ""
    }
    if (TWO.has(op)) return timed[s] || timed[t] ? "arithmetic on time" : (set(r, 0), "")
    if (FROM_T.has(op)) return timed[t] ? "arithmetic on time" : (set(r, 0), "")
    if (FROM_S.has(op)) return timed[s] ? "arithmetic on time" : (set(r, 0), "")
    if (op === "nsa" || op === "nsau") return timed[s] ? "arithmetic on time" : (set(t, 0), "")
    if (SHIFT.has(op)) return timed[s] ? "a shift by time" : ""
    if (op === "ret") return timed[0] ? "a jump on time" : ""
    if (op === "jx") return timed[s] ? "a jump on time" : ""
    if (op === "call0") return set(0, 0), ""
    if (op === "callx0") return timed[s] ? "a jump on time" : (set(0, 0), "")
    if (op === "rsil") return set(t, 0), ""
    if (op === "rsr") {
      if (imm !== SR.CCOUNT && !READABLE_SR.has(imm)) return `rsr ${imm}`
      return set(t, imm === SR.CCOUNT ? 1 : 0), ""
    }
    if (op === "wsr" || op === "xsr") return timed[t] ? "time in a special register" : WRITABLE_SR.has(imm) ? "" : `${op} ${imm}`
    return op
  }

  private load(addr: number, size: number, s: number, t: number): string {
    if (this.timed[s]) return "an address from time"
    this.timed[t] = 0
    if (addr >= DRAM && addr < DRAM + DRAM_SIZE) {
      const word = (addr - DRAM) >> 2
      if (this.timedWords.has(word)) {
        if (size !== 4) return "part of a time stamp"
        if (!this.before.has(word)) this.readTimed.add(word)
        this.timed[t] = 1
      } else if (!this.before.has(word)) this.readPlain.add(word)
      return ""
    }
    if ((addr >= FLASH && addr < FLASH_END) || (addr >= IRAM && addr < IRAM_END) || STEADY.has(addr)) return ""
    return `read ${addr.toString(16)}`
  }
  private store(addr: number, size: number, s: number, t: number): string {
    if (this.timed[s]) return "an address from time"
    if (STEADY.has(addr) && size === 4 && !this.timed[t] && this.cpu.bus.read(addr, 4) === this.cpu.a[t]) return ""
    if (addr < DRAM || addr >= DRAM + DRAM_SIZE) return `write ${addr.toString(16)}`
    const word = (addr - DRAM) >> 2
    if (size !== 4 && (this.timed[t] || this.timedWords.has(word))) return "part of a time stamp"
    this.keep(word)
    if (this.timed[t]) this.timedWords.add(word)
    else this.timedWords.delete(word)
    return ""
  }
}
