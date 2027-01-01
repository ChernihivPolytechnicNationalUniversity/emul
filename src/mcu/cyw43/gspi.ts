export const FUNCTION = { BUS: 0, BACKPLANE: 1, WLAN: 2 } as const
const REG = { CONTROL: 0, STATUS_ENABLE: 2, INTERRUPT: 4, ENABLE: 6, STATUS: 8, INFO: 0xc, TEST: 0x14, DELAY: 0x1c } as const
const CONTROL = { WORD_32: 1, BIG: 2, ACTIVE_HIGH: 0x20 } as const
export const INTERRUPT = { UNAVAILABLE: 1, PACKET: 0x20, F1: 0x2000 } as const
const STATUS = { UNAVAILABLE: 1, READY: 0x20, PACKET: 0x100 } as const
const TEST_PATTERN = 0xfeedbead
const REGISTERS = 0x20
const COMMAND_BITS = 32
const ENABLED_AND_READY = 3
const WORD_16 = 0x10001

type Phase = "command" | "write" | "read" | "over"

/** What stands behind the bus. */
export interface GspiTarget {
  readonly ready: boolean
  readBackplane(addr: number): number
  writeBackplane(addr: number, bytes: Uint8Array): void
  frame(bytes: Uint8Array): void
}

/**
 * The slave's side of the chip's half-duplex SPI bus: command word, functions 0 to 2, status and the interrupt on the data line
 * (cyw43-driver, cyw43_spi.h; pico-sdk, cyw43_bus_pio_spi.c).
 */
export class Gspi {
  private readonly target: GspiTarget
  private readonly registers = new Uint8Array(REGISTERS)
  private readonly queue: Uint8Array[] = []
  private missed = false
  private phase: Phase = "command"
  private shift = 0
  private bits = 0
  private bytes: number[] = []
  private command = { write: false, step: true, fn: 0, addr: 0, length: 0 }
  private out = new Uint8Array(0)
  private outBit = 0
  private popped = false
  private f1 = false

  constructor(target: GspiTarget) {
    this.target = target
  }
  reset() {
    this.registers.fill(0)
    this.registers[REG.CONTROL + 1] = this.registers[REG.DELAY + FUNCTION.BACKPLANE] = 4
    this.queue.length = 0
    this.missed = this.f1 = false
    this.select()
  }

  /** The chip select has gone low: a transaction starts with its command. */
  select() {
    this.phase = "command"
    this.shift = this.bits = this.outBit = 0
    this.bytes = []
    this.popped = false
  }
  /** The chip select has gone high. */
  deselect() {
    if (this.popped) this.pop()
    this.popped = false
    this.phase = "over"
  }
  get answering() {
    return this.phase === "read"
  }
  /** The bit on the data line while the chip answers. */
  get level() {
    return this.answering && ((this.out[this.outBit >> 3] ?? 0) & (0x80 >> (this.outBit & 7))) !== 0
  }
  /** The interrupt on the data line between transactions. */
  get interrupt() {
    const on = (this.flags & this.half(REG.ENABLE)) !== 0
    return this.registers[REG.CONTROL] & CONTROL.ACTIVE_HIGH ? on : !on
  }
  /** `count` bits from the host, the first of them the highest. */
  input(value: number, count: number) {
    for (let n = count - 1; n >= 0; n--) {
      this.shift = (this.shift << 1) | ((value >>> n) & 1)
      if (++this.bits & 7) continue
      this.bytes.push(this.shift & 255)
      if (this.phase === "command" && this.bits === COMMAND_BITS) this.decode()
      else if (this.phase === "write" && this.bytes.length === this.padded) this.store()
    }
  }
  /** The next `count` bits to the host. */
  output(count: number) {
    let v = 0
    for (let n = 0; n < count; n++) {
      v = (v << 1) | (this.level ? 1 : 0)
      this.outBit++
    }
    return v
  }

  enqueue(frame: Uint8Array) {
    this.queue.push(frame)
    this.flag(INTERRUPT.PACKET)
  }
  drop() {
    if (this.queue.length) this.pop()
  }
  /** The level of function 1's interrupt, which the Bluetooth half uses. */
  setBackplaneInterrupt(on: boolean) {
    if (on && !this.f1) this.flag(INTERRUPT.F1)
    this.f1 = on
  }
  private pop() {
    this.queue.shift()
    if (!this.queue.length) this.registers[REG.INTERRUPT] &= ~INTERRUPT.PACKET
  }
  private half(at: number) {
    return this.registers[at] | (this.registers[at + 1] << 8)
  }
  private get flags() {
    return this.half(REG.INTERRUPT)
  }
  private flag(bits: number) {
    this.registers[REG.INTERRUPT] |= bits & 255
    this.registers[REG.INTERRUPT + 1] |= bits >> 8
  }
  /** Where a byte of the program stands on the wire: words go out high byte first unless the bus is set to big endian. */
  private lane(n: number) {
    const mode = this.registers[REG.CONTROL]
    return mode & CONTROL.BIG ? n : mode & CONTROL.WORD_32 ? n ^ 3 : n ^ 1
  }
  private get padded() {
    return (this.command.length + 3) & ~3
  }
  private taken() {
    return Uint8Array.from(this.bytes, (_, n) => this.bytes[this.lane(n)] ?? 0)
  }
  private decode() {
    const v = new DataView(this.taken().buffer).getUint32(0, true)
    this.command = { write: v >>> 31 === 1, step: ((v >>> 30) & 1) === 1, fn: (v >>> 28) & 3, addr: (v >>> 11) & 0x1ffff, length: v & 0x7ff }
    this.bytes = []
    if (this.command.write) this.phase = this.command.length ? "write" : "over"
    else this.answer(this.fetch())
  }
  private store() {
    const { fn, addr, length } = this.command
    const data = this.taken().subarray(0, length)
    if (fn === FUNCTION.BUS) data.forEach((v, n) => this.writeRegister(addr + n, v))
    else if (fn === FUNCTION.BACKPLANE) this.target.writeBackplane(addr, data)
    else if (fn === FUNCTION.WLAN && this.target.ready) this.target.frame(data)
    this.phase = "over"
    if (this.registers[REG.STATUS_ENABLE] & 1) this.answer(new Uint8Array(0))
  }
  private answer(data: Uint8Array) {
    const pad = !this.command.write && this.command.fn === FUNCTION.BACKPLANE ? this.registers[REG.DELAY + FUNCTION.BACKPLANE] : 0
    const body = (data.length + 3) & ~3
    const out = new Uint8Array(pad + body + 4)
    for (let n = 0; n < body; n++) out[pad + this.lane(n)] = data[n] ?? 0
    if (this.registers[REG.STATUS_ENABLE] & 1) {
      const status = this.status()
      for (let n = 0; n < 4; n++) out[pad + body + this.lane(n)] = status >>> (8 * n)
    }
    this.out = out
    this.outBit = 0
    this.phase = "read"
  }
  private fetch() {
    const { fn, addr, length, step } = this.command
    if (fn === FUNCTION.WLAN) {
      const frame = this.queue[0]
      this.popped = frame !== undefined
      this.missed = !frame
      if (!frame) this.flag(INTERRUPT.UNAVAILABLE)
      return Uint8Array.from({ length }, (_, n) => frame?.[n] ?? 0)
    }
    const read = (at: number) => (fn === FUNCTION.BUS ? this.readRegister(at) : fn === FUNCTION.BACKPLANE ? this.target.readBackplane(at) : 0)
    return Uint8Array.from({ length }, (_, n) => read(step ? addr + n : addr + (n & 3)))
  }
  private status() {
    const next = this.queue[0]
    return (this.missed ? STATUS.UNAVAILABLE : 0) | (this.target.ready ? STATUS.READY : 0) | (next ? STATUS.PACKET | (next.length << 9) : 0)
  }
  private readRegister(at: number) {
    const byte = (v: number) => (v >>> (8 * (at & 3))) & 255
    if (at >= REG.STATUS && at < REG.STATUS + 4) return byte(this.status())
    if (at >= REG.INFO && at < REG.INFO + 4) return byte(ENABLED_AND_READY * WORD_16)
    if (at >= REG.TEST && at < REG.TEST + 4) return byte(TEST_PATTERN)
    return this.registers[at] ?? 0
  }
  private writeRegister(at: number, v: number) {
    if (at === REG.INTERRUPT || at === REG.INTERRUPT + 1) this.registers[at] &= ~v
    else if (at < REGISTERS) this.registers[at] = v
  }
}
