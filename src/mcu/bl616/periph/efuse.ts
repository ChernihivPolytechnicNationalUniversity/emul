import { IRQ, NEVER, type Peripheral, type Soc } from "../soc"

const BYTES = 512
const CONTROL = 0x800
const CONFIGURED = [0x804, 0x808, 0x80c, 0x814]
const LOADED = 3
const BUSY = 1 << 2
const PROGRAM = 1 << 3
const TRIGGER = 1 << 4
const PROTECT = 0xbf
const POWERED = 1 << 16
const DONE = 1 << 20
const DONE_CLEAR = 1 << 21
const DONE_SET = 1 << 22
const KEPT = 0x000d0060
const LOAD_TIME = 20e-6
/** One fuse at a time (Bouffalo SDK, bflb_ef_ctrl.c: the pulse is 11 to 13 µs). */
const PULSE = 12e-6
const LOCKS = [0x7c, 0xfc, 0x1fc]
const slots = (first: number, base: number, count: number, words = 4) => Array.from({ length: count }, (_, n) => [first + n, base + 4 * words * n, words] as const)
/** The bit of each lock word that stops the writing of a range: its first byte and its words (ef_data_reg.h). */
const WRITE_LOCKS: (readonly [bit: number, base: number, words: number])[][] = [
  [[14, 0x00, 1], [15, 0x04, 4], [16, 0x14, 2], ...slots(17, 0x1c, 4), ...slots(21, 0x5c, 4, 1), [25, 0x6c, 4]],
  [...slots(15, 0x80, 7), ...slots(22, 0xf0, 3, 1)],
  slots(16, 0x100, 16),
]
const READ_LOCKS: typeof WRITE_LOCKS = [[[26, 0x04, 4], ...slots(27, 0x1c, 4), [31, 0x6c, 4]], slots(25, 0x80, 7), []]

const zeroBits = (bytes: readonly number[]) => bytes.reduce((n, b) => n + 8 - b.toString(2).replaceAll("0", "").length, 0)
const ones = (v: number) => (v.toString(2).match(/1/g)?.length ?? 0) & 1

/** Factory trims: the byte of the enable bit and its place, the parity's place, the value's byte, place and width (bl616_ef_cfg.c). */
const TRIMS: Record<string, readonly [flag: number, enable: number, parity: number, base: number, at: number, width: number]> = {
  ldo33: [0x78, 13, 12, 0x78, 8, 4],
  ldo11: [0x78, 7, 6, 0x78, 2, 4],
  rc32m: [0x78, 1, 0, 0x7c, 4, 8],
  rc32k: [0xec, 19, 18, 0xec, 8, 10],
  gpadcGain: [0xf0, 27, 26, 0xf0, 14, 12],
  tsen: [0xf0, 13, 12, 0xf0, 0, 12],
}
/** The codes the analog blocks have after reset, so that a chip without tolerances needs no correction. */
const CODES: Record<keyof typeof TRIMS, number> = { ldo33: 8, ldo11: 8, rc32m: 0x60, rc32k: 0x12c, gpadcGain: 0, tsen: 2042 }
const FLASH_4MB = 2
const QFN40 = 0

export type EfuseContents = { mac: readonly number[]; version: number }
/** A BL616C50 in its QFN40 package, 4 MB of flash inside and no PSRAM. */
export const M0S_EFUSE: EfuseContents = { mac: [0xb4, 0x0e, 0xcf, 0x61, 0x60, 0x50], version: 1 }

/** The fuses and their controller (Bouffalo SDK, bflb_ef_ctrl.c, bl616_ef_cfg.c). */
export class Efuse implements Peripheral {
  private readonly soc: Soc
  readonly fuses = new Uint8Array(BYTES)
  private readonly words = new Uint8Array(BYTES)
  private readonly regs = new Map<number, number>()
  private control = 0
  private until = NEVER
  private done = false

  constructor(soc: Soc, contents: EfuseContents = M0S_EFUSE) {
    this.soc = soc
    this.burn(contents)
  }
  private put(o: number, at: number, width: number, v: number) {
    const w = new DataView(this.fuses.buffer)
    w.setInt32(o, w.getInt32(o, true) | ((v & (2 ** width - 1)) << at), true)
  }
  private place(mac: readonly number[]) {
    ;[...mac].reverse().forEach((b, n) => (this.fuses[0x14 + n] = b))
    this.put(0x18, 16, 6, zeroBits(mac))
  }
  private burn({ mac, version }: EfuseContents) {
    this.place(mac)
    this.put(0x18, 22, 2, QFN40)
    this.put(0x18, 26, 3, FLASH_4MB)
    this.put(0x18, 29, 3, version)
    for (const [name, [flag, enable, parity, base, at, width]] of Object.entries(TRIMS)) {
      this.put(flag, enable, 1, 1)
      this.put(flag, parity, 1, ones(CODES[name]))
      this.put(base, at, width, CODES[name])
    }
    this.autoload()
  }
  set mac(mac: readonly number[]) {
    this.fuses.fill(0, 0x14, 0x1a)
    const w = new DataView(this.fuses.buffer)
    w.setUint32(0x18, w.getUint32(0x18, true) & ~(63 << 16), true)
    this.place(mac)
    this.autoload()
  }
  get mac() {
    return [...this.fuses.subarray(0x14, 0x1a)].reverse()
  }
  /** Power-on: the hardware reads the fuses by itself. */
  autoload() {
    this.words.set(this.fuses)
    READ_LOCKS.forEach((locks, n) => {
      const v = this.lockWord(n)
      for (const [bit, base, count] of locks) if ((v >>> bit) & 1) this.words.fill(0, base, base + 4 * count)
    })
  }
  private lockWord(n: number) {
    return new DataView(this.fuses.buffer).getUint32(LOCKS[n], true)
  }
  reset() {
    this.regs.clear()
    this.control = 0
    this.until = NEVER
    this.done = false
    this.autoload()
    this.interrupts()
  }
  get expiry() {
    return this.until
  }
  expire() {
    if (!(this.control & PROGRAM)) this.autoload()
    this.until = NEVER
    this.done = true
    this.interrupts()
    this.soc.reschedule()
  }
  private interrupts() {
    this.soc.interrupt(IRQ.EFUSE, this.done)
  }
  private program() {
    const allowed = new Uint8Array(BYTES).fill(1)
    WRITE_LOCKS.forEach((locks, n) => {
      const v = this.lockWord(n)
      for (const [bit, base, count] of locks) if ((v >>> bit) & 1) allowed.fill(0, base, base + 4 * count)
    })
    let pulses = 0
    this.words.forEach((v, n) => {
      const fresh = allowed[n] ? v & ~this.fuses[n] : 0
      pulses += zeroBits([~fresh & 255])
      this.fuses[n] |= fresh
    })
    return pulses * PULSE
  }
  read(o: number) {
    if (o < BYTES) return new DataView(this.words.buffer).getInt32(o & ~3, true)
    if (o === CONTROL) return this.control | (this.until === NEVER ? LOADED : BUSY) | (this.done ? DONE : 0)
    return this.regs.get(o) ?? 0
  }
  write(o: number, v: number) {
    if (o < BYTES) return new DataView(this.words.buffer).setInt32(o & ~3, v, true)
    if (CONFIGURED.includes(o)) return void this.regs.set(o, v)
    if (o !== CONTROL || ((v >>> 8) & 255) !== PROTECT) return
    const starts = (v & TRIGGER) !== 0 && !(this.control & TRIGGER) && this.until === NEVER
    this.control = v & (KEPT | PROGRAM | TRIGGER | POWERED)
    if (v & DONE_CLEAR) this.done = false
    if (v & DONE_SET) this.done = true
    if (starts && (!(v & PROGRAM) || v & POWERED)) this.until = this.soc.time + (v & PROGRAM ? this.program() + PULSE : LOAD_TIME)
    this.interrupts()
    this.soc.reschedule()
  }
}
