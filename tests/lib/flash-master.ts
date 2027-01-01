import type { DigitalPart } from "@/sim/digital-part"

const LINES = ["IO0", "IO1", "IO2", "IO3"] as const
type Width = 1 | 2 | 4
export type Frame = { bytes?: readonly number[]; quad?: readonly number[]; dual?: readonly number[]; dummy?: number; read?: number; on?: Width; bits?: number }

/** An SPI master on the pins of a serial flash at 3.3 V: a frame is a command on one line, more on two or four, empty clocks and what it reads. */
export class FlashMaster {
  time = 0
  supply = 3.3
  period = 1e-7
  readonly volts: Record<string, number> = {}
  private readonly part: DigitalPart
  private readonly idle: boolean
  constructor(part: DigitalPart, { mode = 0 }: { mode?: 0 | 3 } = {}) {
    this.part = part
    this.idle = mode === 3
    part.reset()
    this.level("CS", true)
    this.level("CLK", this.idle)
    this.level("IO2", true)
    this.level("IO3", true)
    this.sense()
    this.wait(6e-3)
  }

  private sense() {
    this.part.senseSupply!(this.supply, (pin) => this.volts[pin] ?? NaN, this.time)
  }

  level(pin: string, high: boolean) {
    this.volts[pin] = high ? this.supply : 0
    this.part.input(pin, high, this.time)
  }

  wait(seconds: number) {
    this.time += seconds
    this.part.tick!(this.time)
    this.sense()
  }

  power(volts: number) {
    for (const pin of Object.keys(this.volts)) if (this.volts[pin] === this.supply) this.volts[pin] = volts
    this.supply = volts
    this.sense()
  }

  private clock(width: Width, value?: number): number {
    if (this.idle) this.level("CLK", false)
    if (value !== undefined) for (let i = 0; i < width; i++) this.level(LINES[i], ((value >> i) & 1) === 1)
    this.time += this.period / 2
    const got = LINES.map((line) => this.part.drive(line))
    this.level("CLK", true)
    this.time += this.period / 2
    if (!this.idle) this.level("CLK", false)
    const lines = width === 1 ? [got[1]] : got.slice(0, width)
    return lines.some((level) => level === null) ? NaN : lines.reduce<number>((sum, level, i) => sum | (level ? 1 << i : 0), 0)
  }

  private send(byte: number, width: Width) {
    for (let at = 8 - width; at >= 0; at -= width) this.clock(width, (byte >> at) & ((1 << width) - 1))
  }

  /** The bytes read; null for one the flash did not drive. */
  frame({ bytes = [], dual = [], quad = [], dummy = 0, read = 0, on = 1, bits = 0 }: Frame): (number | null)[] {
    this.level("CS", false)
    for (const byte of bytes) this.send(byte, 1)
    for (const byte of dual) this.send(byte, 2)
    for (const byte of quad) this.send(byte, 4)
    for (let i = 0; i < dummy + bits; i++) this.clock(1)
    const got = Array.from({ length: read }, () => {
      let byte = 0
      for (let taken = 0; taken < 8; taken += on) byte = byte * (1 << on) + this.clock(on)
      return Number.isNaN(byte) ? null : byte
    })
    this.time += this.period / 2
    this.level("CS", true)
    this.time += this.period
    this.sense()
    return got
  }

  send1(...bytes: number[]) {
    this.frame({ bytes })
  }

  ask(bytes: readonly number[], read = 1) {
    return this.frame({ bytes, read })
  }
}
