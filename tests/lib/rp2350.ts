import { Rp2350 } from "@/mcu/rp2350/mcu"

export const FLASH = 0x10000000
export const SRAM = 0x20000000
export const CLOCKS = 0x40010000
export const PSM = 0x40018000
export const RESETS = 0x40020000
export const IO = 0x40028000
export const PADS = 0x40038000
export const XOSC = 0x40048000
export const PLL_SYS = 0x40050000
export const UART0 = 0x40070000
export const UART1 = 0x40078000
export const TIMER0 = 0x400b0000
export const TIMER1 = 0x400b8000
export const TICKS = 0x40108000
export const SIO = 0xd0000000
export const XOR = 0x1000
export const SET = 0x2000
export const CLR = 0x3000

export const ZERO = 0
export const RA = 1
export const SP = 2
export const T0 = 5
export const T1 = 6
export const T2 = 7
export const S0 = 8
export const S1 = 9
export const A0 = 10
export const A1 = 11
export const A2 = 12

/** Encodings of the RV32I and Zicsr instructions the chip's tests run (RISC-V unprivileged ISA, instruction set listings). */
export class Asm {
  readonly words: number[] = []
  private readonly labels = new Map<string, number>()
  private readonly fixes: { at: number; to: string; put: (offset: number) => number }[] = []
  readonly base: number

  constructor(base = FLASH) {
    this.base = base
  }
  private i(imm: number, rs1: number, f3: number, rd: number, op: number) {
    this.words.push((imm << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op)
  }
  private jump(to: string, put: (offset: number) => number) {
    this.fixes.push({ at: this.words.length, to, put })
    this.words.push(0)
  }
  private branch(f3: number, rs1: number, rs2: number, to: string) {
    this.jump(to, (o) => (((o >> 12) & 1) << 31) | (((o >> 5) & 63) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (((o >> 1) & 15) << 8) | (((o >> 11) & 1) << 7) | 0x63)
  }
  label(name: string) {
    this.labels.set(name, this.words.length)
  }
  addi(rd: number, rs1: number, imm: number) {
    this.i(imm, rs1, 0, rd, 0x13)
  }
  li(rd: number, v: number) {
    this.words.push((((v + 0x800) & 0xfffff000) | (rd << 7) | 0x37) | 0)
    this.addi(rd, rd, (v << 20) >> 20)
  }
  lw(rd: number, offset: number, rs1: number) {
    this.i(offset, rs1, 2, rd, 3)
  }
  sw(rs2: number, offset: number, rs1: number) {
    this.words.push(((offset >> 5) << 25) | (rs2 << 20) | (rs1 << 15) | (2 << 12) | ((offset & 31) << 7) | 0x23)
  }
  jalr(rd: number, rs1: number) {
    this.i(0, rs1, 0, rd, 0x67)
  }
  csrrw(rd: number, csr: number, rs1: number) {
    this.i(csr, rs1, 1, rd, 0x73)
  }
  csrrs(rd: number, csr: number, rs1: number) {
    this.i(csr, rs1, 2, rd, 0x73)
  }
  csrrsi(rd: number, csr: number, imm: number) {
    this.i(csr, imm, 6, rd, 0x73)
  }
  csrrci(rd: number, csr: number, imm: number) {
    this.i(csr, imm, 7, rd, 0x73)
  }
  mret() {
    this.words.push(0x30200073)
  }
  wfi() {
    this.words.push(0x10500073)
  }
  jal(rd: number, to: string) {
    this.jump(to, (o) => (((o >> 20) & 1) << 31) | (((o >> 1) & 0x3ff) << 21) | (((o >> 11) & 1) << 20) | (((o >> 12) & 255) << 12) | (rd << 7) | 0x6f)
  }
  j(to: string) {
    this.jal(ZERO, to)
  }
  beqz(rs1: number, to: string) {
    this.branch(0, rs1, ZERO, to)
  }
  bnez(rs1: number, to: string) {
    this.branch(1, rs1, ZERO, to)
  }
  bne(rs1: number, rs2: number, to: string) {
    this.branch(1, rs1, rs2, to)
  }
  bltz(rs1: number, to: string) {
    this.branch(4, rs1, ZERO, to)
  }
  addressOf(name: string) {
    const at = this.labels.get(name)
    if (at === undefined) throw new Error(`no label ${name}`)
    return this.base + 4 * at
  }
  /** Loads a label's address; its place has to be known by then. */
  la(rd: number, name: string) {
    this.li(rd, this.addressOf(name))
  }
  finish() {
    for (const { at, to, put } of this.fixes) this.words[at] = put(this.addressOf(to) - (this.base + 4 * at))
    return this.words
  }
}

/** The smallest IMAGE_DEF the boot ROM starts on the RISC-V cores (RP2350 datasheet, table 504). */
export const RISCV_IMAGE_DEF = [0xffffded3, 0x11010142, 0x000001ff, 0x00000000, 0xab123579]
export const bytes = (words: readonly number[]) => new Uint8Array(Uint32Array.from(words, (w) => w >>> 0).buffer)

/** A flash image of a program that starts at the bottom of flash, where a loop without an entry point begins (§5.9.5.2). */
export function flashImage(write: (a: Asm) => void): ArrayBuffer {
  const a = new Asm()
  write(a)
  return bytes([...a.finish(), ...RISCV_IMAGE_DEF]).buffer as ArrayBuffer
}

export const word = (m: Rp2350, addr: number) => m.read(addr, 4) >>> 0
export const put = (m: Rp2350, addr: number, v: number) => m.write(addr, v | 0, 4)
export const run = (m: Rp2350, seconds: number) => m.runUntil(m.time + seconds)

export function started(write: (a: Asm) => void): Rp2350 {
  const m = new Rp2350()
  m.load(flashImage(write), "program.bin")
  m.runUntil(0.01)
  return m
}

/** A chip whose core 0 waits and whose blocks are out of reset, timed by the 12 MHz crystal with 1 µs ticks. */
export function idleChip(): Rp2350 {
  const m = started((a) => {
    a.label("wait")
    a.wfi()
    a.j("wait")
  })
  crystal(m)
  return m
}

export function crystal(m: Rp2350) {
  put(m, RESETS, 0)
  put(m, XOSC, 0xfabaa0)
  put(m, CLOCKS + 0x30, 2)
  put(m, CLOCKS + 0x3c, 0)
  put(m, CLOCKS + 0x48, 0x800)
  for (let n = 0; n < 6; n++) {
    put(m, TICKS + 12 * n + 4, 12)
    put(m, TICKS + 12 * n, 1)
  }
}

export function pllSys150(m: Rp2350) {
  put(m, PLL_SYS, 1)
  put(m, PLL_SYS + 8, 125)
  put(m, PLL_SYS + CLR + 4, 0x21)
  put(m, PLL_SYS + 12, (5 << 16) | (2 << 12))
  put(m, PLL_SYS + CLR + 4, 8)
  put(m, CLOCKS + 0x3c, 0)
  put(m, CLOCKS + 0x3c, 1)
}

const DESK = SRAM + 0x1000
const LOAD = 1
const STORE = 2

/** Writes the loop that reads and writes for a core what the test asks through SRAM. */
function clerk(a: Asm) {
  a.label("clerk")
  a.csrrs(T0, 0xf14, ZERO)
  a.li(S0, DESK)
  a.beqz(T0, "ready")
  a.addi(S0, S0, 16)
  a.label("ready")
  a.lw(T0, 0, S0)
  a.beqz(T0, "ready")
  a.lw(T1, 4, S0)
  a.lw(T2, 8, S0)
  a.addi(T0, T0, -STORE)
  a.beqz(T0, "store")
  a.lw(T2, 0, T1)
  a.sw(T2, 8, S0)
  a.j("done")
  a.label("store")
  a.sw(T2, 0, T1)
  a.label("done")
  a.sw(ZERO, 0, S0)
  a.j("ready")
}

/** A chip on which each core reads and writes on request, for the registers that differ between the cores. */
export class TwoCores {
  readonly m = started(clerk)

  constructor() {
    crystal(this.m)
  }
  private ask(core: number, kind: number, addr: number, v: number) {
    const desk = DESK + 16 * core
    put(this.m, desk + 4, addr)
    put(this.m, desk + 8, v)
    put(this.m, desk, kind)
    const end = this.m.time + 1e-3
    while (word(this.m, desk) !== 0 && this.m.time < end) run(this.m, 2e-6)
    if (word(this.m, desk) !== 0) throw new Error(`core ${core} did not answer`)
    return word(this.m, desk + 8)
  }
  read(core: number, addr: number) {
    return this.ask(core, LOAD, addr, 0)
  }
  write(core: number, addr: number, v: number) {
    this.ask(core, STORE, addr, v)
  }
  /** Sends a word through the FIFO and gives what core 1 echoes. */
  exchange(v: number) {
    this.write(0, SIO + 0x54, v)
    return this.read(0, SIO + 0x58)
  }
  drain() {
    for (let n = 0; n < 8 && this.read(0, SIO + 0x50) & 1; n++) this.read(0, SIO + 0x58)
  }
  launch(entry = FLASH) {
    this.drain()
    return [0, 0, 1, 0, SRAM + 0x8000, entry].map((v) => this.exchange(v))
  }
  /** Both cores at work, with nothing left in the FIFOs. */
  static ready() {
    const t = new TwoCores()
    t.launch()
    t.read(1, SIO)
    return t
  }
}

export type Edge = { level: boolean; at: number }

/** The levels a pin drives from now on. */
export function edgesOf(m: Rp2350, pin: number): Edge[] {
  const seen: Edge[] = []
  const before = m.gpio.onDrive
  m.gpio.onDrive = (p, d) => {
    before(p, d)
    if (p === pin && (d === "high" || d === "low")) seen.push({ level: d === "high", at: m.time })
  }
  return seen
}
export const levelAt = (edges: readonly Edge[], at: number, idle = true) => edges.filter((e) => e.at <= at).at(-1)?.level ?? idle

/** Gives a pin a source outside the chip. */
export function drivePin(m: Rp2350, pin: number, level: boolean, at = m.time) {
  m.gpio.wired |= 1 << pin
  m.setPadAt(pin, level, at)
}
export const padAt = (pin: number) => PADS + 4 + 4 * pin
export const ctrlAt = (pin: number) => IO + 4 + 8 * pin
/** Gives a pin a function, its input on and its isolation off (§9.7). */
export function selectPin(m: Rp2350, pin: number, func: number, pad = 0x56) {
  put(m, padAt(pin), pad)
  put(m, ctrlAt(pin), func)
}
