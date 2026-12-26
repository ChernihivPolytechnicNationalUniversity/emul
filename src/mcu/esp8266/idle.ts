import { SR, type LxCpu } from "./cpu"
import { decode, type Insn } from "./decode"
import { FLASH, FLASH_WINDOW } from "./soc"

const DRAM = 0x3ffe8000
const DRAM_SIZE = 0x18000
const IRAM = 0x40100000
const IRAM_END = 0x40110000
const FLASH_END = FLASH + FLASH_WINDOW
const LONGEST = 6_000
const PRICE = 100
const QUIET_VISITS = 3
const MOST_FAILS = 8
const SHIFT_BY = 104_729
const WORTH = 60
const ROOM = 20_000
const STAMP = 1
const DERIVED = 2
const MICROS = 0x3ff20c00
const FIRST_SCRATCH = 3
const LAST_SCRATCH = 11
const MOST_WRAPS = 1000
const READABLE_SR = new Set<number>([SR.SAR, SR.EPC1, SR.EXCSAVE1, SR.PS, SR.VECBASE, SR.EXCCAUSE, SR.EXCVADDR, SR.INTENABLE])
const WRITABLE_SR = new Set<number>([SR.SAR, SR.EPC1, SR.EXCSAVE1, SR.PS])
const STEADY = new Set([0x3ff00014])

const K = { NOTHING: 0, LITERAL: 1, LOAD: 2, STORE: 3, CONSTANT: 4, COPY: 5, COPY_WIDE: 6, ADD: 7, SUB: 8, COMPARE: 9, TEST: 10, MOVE: 11, TWO: 12, FROM_T: 13, FROM_S: 14, COUNT_BITS: 15, SHIFT: 16, RET: 17, JUMP: 18, CALL: 19, CALL_REGISTER: 20, LOCK: 21, READ_SPECIAL: 22, WRITE_SPECIAL: 23, OTHER: 24 } as const
type Kind = (typeof K)[keyof typeof K]
const KINDS = new Map<string, Kind>(
  (
    [
      [K.NOTHING, "memw extw isync rsync esync dsync excw nop ssai j rfe"],
      [K.LITERAL, "l32r"],
      [K.LOAD, "l8ui l16ui l16si l32i"],
      [K.STORE, "s8i s16i s32i"],
      [K.CONSTANT, "movi"],
      [K.COPY, "addi"],
      [K.COPY_WIDE, "mov addmi"],
      [K.ADD, "add"],
      [K.SUB, "sub"],
      [K.COMPARE, "bnone bany ball bnall beq bne blt bge bltu bgeu bbc bbs"],
      [K.TEST, "beqi bnei blti bgei bltui bgeui bbci bbsi beqz bnez bltz bgez"],
      [K.MOVE, "moveqz movnez movltz movgez"],
      [K.TWO, "and or xor addx2 addx4 addx8 subx2 subx4 subx8 mull mul16u mul16s src"],
      [K.FROM_T, "neg abs extui srai srli srl sra"],
      [K.FROM_S, "slli sll"],
      [K.COUNT_BITS, "nsa nsau"],
      [K.SHIFT, "ssr ssl ssa8l ssa8b"],
      [K.RET, "ret"],
      [K.JUMP, "jx"],
      [K.CALL, "call0"],
      [K.CALL_REGISTER, "callx0"],
      [K.LOCK, "rsil"],
      [K.READ_SPECIAL, "rsr"],
      [K.WRITE_SPECIAL, "wsr xsr"],
    ] as [Kind, string][]
  ).flatMap(([kind, ops]) => ops.split(" ").map((op): [string, Kind] => [op, kind])),
)
const MOVE: Record<string, (v: number) => boolean> = { moveqz: (v) => v === 0, movnez: (v) => v !== 0, movltz: (v) => v < 0, movgez: (v) => v >= 0 }
const SIZES: Record<string, number> = { l8ui: 1, l16ui: 2, l16si: 2, l32i: 4, s8i: 1, s16i: 2, s32i: 4 }
type Line = Insn & { kind: Kind; size: number; into: number }

function lineOf(insn: Insn): Line {
  const op = insn.op.endsWith(".n") ? insn.op.slice(0, -2) : insn.op
  const kind = KINDS.get(op) ?? K.OTHER
  const into = kind === K.CONSTANT ? (insn.len === 2 ? insn.s : insn.t) : kind === K.COPY ? (insn.len === 2 ? insn.r : insn.t) : insn.t
  return { ...insn, op, kind, size: SIZES[op] ?? 0, into }
}

export interface IdleHost {
  readonly epoch: () => number
  readonly romState: () => string
  readonly romArguments: (pc: number) => number | undefined
  readonly romArithmetic: (pc: number) => number | undefined
  readonly millis: () => number | undefined
  readonly systemTime: () => number | undefined
  readonly cycleAtMicros: (us: number) => number
  readonly micros: () => number
}

type Start = { a: Int32Array; sr: Int32Array; ps: number; sar: number; rom: string; cycles: number; instructions: number; epoch: number }
type Pass = { cycles: number; instructions: number; visits: number; stamps: number[]; epoch: number; horizon: number }
type Clock = { ret: number; sp: number; micros: number; inner: number; value: number; written: number }

export class IdleLoop {
  enabled = true
  exact = false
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
  private readonly decoded = new Map<number, Line>()
  private codeEpoch = 0
  private tries = 0
  private fails = 0
  private quiet = 0
  private quietEpoch = -1
  private retryAt = 0
  private horizon = Infinity
  private clock: Clock | null = null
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
      const { epoch, horizon, cycles } = this.pass
      if (epoch !== host.epoch()) this.expire()
      else if (cpu.cycles + cycles >= horizon) {
        this.expire()
        this.retryAt = Math.max(this.retryAt, horizon)
      }
      else if (++this.visits < this.pass.visits) return
      else this.visits = 0
    }
    if (this.pass) return this.skip(Math.min(event, until, this.pass.horizon))
    if (this.quietEpoch !== host.epoch()) {
      this.quietEpoch = host.epoch()
      this.quiet = 0
    }
    if (++this.quiet < QUIET_VISITS || cpu.cycles < this.retryAt || event - cpu.cycles < ROOM) return
    this.launch()
  }
  private launch() {
    const { cpu } = this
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
    this.clock = null
    this.horizon = Infinity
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
    const wait = (this.spent + 1) * PRICE * 2 ** this.fails
    this.retryAt = this.cpu.cycles + wait + ((++this.tries * SHIFT_BY) % wait)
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
    this.pass = { cycles, instructions: cpu.instructions - from.instructions, visits: this.visits, stamps, epoch: from.epoch, horizon: this.horizon }
    this.visits = 0
    return true
  }
  private forget(word: number): false {
    this.guess.delete(word)
    this.drop("a stamp that stands still")
    return false
  }

  rom(pc: number) {
    const operands = this.host.romArithmetic(pc)
    if (operands !== undefined) {
      let from = 0
      for (let i = 0; i < operands; i++) from |= this.timed[2 + i]
      if (from && !this.clock) return this.drop("arithmetic on time")
      this.timed[2] = this.timed[3] = from ? DERIVED : 0
      if (this.clock) this.clock.written |= 0b1100
      return
    }
    const args = this.host.romArguments(pc)
    if (this.clock) return this.drop("a ROM call inside millis")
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
      if (this.clock && this.leftClock(pc)) return
      let i = decoded.get(pc)
      if (!i) {
        i = lineOf(decode(cpu.bus.fetch(pc), pc))
        decoded.set(pc, i)
      }
      const why = this.follow(i)
      if (why) this.drop(why)
      cpu.step()
    }
  }
  private follow(i: Line): string {
    if (this.clock) return this.insideClock(i, this.clock)
    const { cpu, timed } = this
    const { r, s, t, imm } = i
    switch (i.kind) {
      case K.NOTHING:
        return ""
      case K.LITERAL:
        timed[t] = 0
        return (imm >= FLASH && imm < FLASH_END) || (imm >= IRAM && imm < IRAM_END) ? "" : "literal"
      case K.LOAD:
        return this.load((cpu.a[s] + imm) >>> 0, i.size, s, t)
      case K.STORE:
        return this.store((cpu.a[s] + imm) >>> 0, i.size, s, t)
      case K.CONSTANT:
        timed[i.into] = 0
        return ""
      case K.COPY:
      case K.COPY_WIDE:
        timed[i.into] = timed[s]
        return ""
      case K.ADD:
        if (timed[s] === DERIVED || timed[t] === DERIVED) return "arithmetic on time"
        if (timed[s] && timed[t]) return "time added to time"
        timed[r] = timed[s] | timed[t]
        return ""
      case K.SUB:
        if (timed[s] === DERIVED || timed[t] === DERIVED) return "arithmetic on time"
        if (timed[t] && !timed[s]) return "time subtracted"
        timed[r] = timed[s] ^ timed[t]
        return ""
      case K.COMPARE:
        return timed[s] || timed[t] ? "a branch on time" : ""
      case K.TEST:
        return timed[s] ? "a branch on time" : ""
      case K.MOVE:
        if (timed[t]) return "a move on time"
        if (MOVE[i.op](cpu.a[t])) timed[r] = timed[s]
        return ""
      case K.TWO:
        if (timed[s] || timed[t]) return "arithmetic on time"
        timed[r] = 0
        return ""
      case K.FROM_T:
        if (timed[t]) return "arithmetic on time"
        timed[r] = 0
        return ""
      case K.FROM_S:
        if (timed[s]) return "arithmetic on time"
        timed[r] = 0
        return ""
      case K.COUNT_BITS:
        if (timed[s]) return "arithmetic on time"
        timed[t] = 0
        return ""
      case K.SHIFT:
        return timed[s] ? "a shift by time" : ""
      case K.RET:
        return timed[0] ? "a jump on time" : ""
      case K.JUMP:
        return timed[s] ? "a jump on time" : ""
      case K.CALL:
        this.called(imm, i.len)
        timed[0] = 0
        return ""
      case K.CALL_REGISTER:
        if (timed[s]) return "a jump on time"
        this.called(cpu.a[s] >>> 0, i.len)
        timed[0] = 0
        return ""
      case K.LOCK:
        timed[t] = 0
        return ""
      case K.READ_SPECIAL:
        if (imm !== SR.CCOUNT && !READABLE_SR.has(imm)) return `rsr ${imm}`
        timed[t] = imm === SR.CCOUNT ? STAMP : 0
        return ""
      case K.WRITE_SPECIAL:
        return timed[t] ? "time in a special register" : WRITABLE_SR.has(imm) ? "" : `${i.op} ${imm}`
    }
    return i.op
  }

  private called(to: number, len: number) {
    if (this.exact || to !== this.host.millis()) return
    this.clock = { ret: this.cpu.pc + len, sp: this.cpu.a[1], micros: -1, inner: -1, value: -1, written: 0 }
  }
  private leftClock(pc: number): boolean {
    const { cpu, timed } = this
    const clock = this.clock!
    if (pc === clock.inner) {
      clock.inner = -1
      clock.value = cpu.a[2] >>> 0
    }
    if (pc !== clock.ret || cpu.a[1] !== clock.sp) return false
    this.clock = null
    const shown = cpu.a[2] >>> 0
    let into = -1
    for (let wraps = 0; wraps < MOST_WRAPS && into < 0; wraps++) {
      const total = wraps * 2 ** 32 + clock.value
      if (Math.floor(total / 1000) % 2 ** 32 === shown) into = total % 1000
    }
    if (clock.micros < 0 || clock.value < 0 || into < 0) {
      this.drop("an unknown clock")
      return true
    }
    this.horizon = Math.min(this.horizon, this.host.cycleAtMicros(clock.micros + 1000 - into))
    timed[2] = 0
    for (let n = FIRST_SCRATCH; n <= LAST_SCRATCH; n++) if ((clock.written >> n) & 1) timed[n] = DERIVED
    return false
  }
  private insideClock(i: Line, clock: Clock): string {
    const { cpu, timed } = this
    const { r, s, t, imm } = i
    let into = t
    let from = 0
    switch (i.kind) {
      case K.NOTHING:
      case K.COMPARE:
      case K.TEST:
      case K.SHIFT:
        return ""
      case K.RET:
        return timed[0] ? "a jump on time" : ""
      case K.STORE:
        return timed[t] ? "time stored inside millis" : this.store((cpu.a[s] + imm) >>> 0, i.size, s, t)
      case K.LITERAL:
        break
      case K.CONSTANT:
        into = i.into
        break
      case K.COPY:
      case K.COPY_WIDE:
        into = i.into
        from = timed[s]
        break
      case K.COUNT_BITS:
        from = timed[s]
        break
      case K.ADD:
      case K.SUB:
      case K.TWO:
        into = r
        from = timed[s] | timed[t]
        break
      case K.MOVE:
        into = r
        from = timed[s] | timed[t] | timed[r]
        break
      case K.FROM_T:
        into = r
        from = timed[t]
        break
      case K.FROM_S:
        into = r
        from = timed[s]
        break
      case K.CALL_REGISTER:
        if (timed[s]) return "a jump on time"
        into = 0
        break
      case K.CALL:
        if (imm === this.host.systemTime()) clock.inner = cpu.pc + i.len
        into = 0
        break
      case K.LOAD: {
        const addr = (cpu.a[s] + imm) >>> 0
        if (addr === MICROS && i.size === 4) {
          if (clock.micros >= 0) return "a clock read twice"
          clock.micros = this.host.micros()
          from = DERIVED
          break
        }
        const why = this.load(addr, i.size, s, t)
        if (why) return why
        from = timed[t]
        break
      }
      default:
        return i.op
    }
    timed[into] = from ? DERIVED : 0
    clock.written |= 1 << into
    return ""
  }

  private load(addr: number, size: number, s: number, t: number): string {
    if (this.timed[s]) return "an address from time"
    this.timed[t] = 0
    if (addr >= DRAM && addr < DRAM + DRAM_SIZE) {
      const word = (addr - DRAM) >> 2
      if (this.timedWords.has(word)) {
        if (size !== 4) return "part of a time stamp"
        if (!this.before.has(word)) this.readTimed.add(word)
        this.timed[t] = STAMP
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
    if (this.timed[t] === DERIVED) return "derived time stored"
    this.keep(word)
    if (this.timed[t]) this.timedWords.add(word)
    else this.timedWords.delete(word)
    return ""
  }
}
