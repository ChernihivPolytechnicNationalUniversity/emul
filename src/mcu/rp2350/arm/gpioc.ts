import type { Coprocessor } from "../../v8m/support"

/** SIO's registers by the low two bits of an operation: write, toggle, set, clear; the high bank stands 4 further on. */
const OUT = [0x10, 0x28, 0x18, 0x20]
const ENABLE = [0x30, 0x48, 0x38, 0x40]
const INPUT = 0x04
const HIGH = 4

/** The GPIO coprocessor: SIO's GPIO registers in one instruction (RP2350 datasheet, 3.6.1). */
export class Gpioc implements Coprocessor {
  private readonly readSio: (offset: number) => number
  private readonly writeSio: (offset: number, v: number) => void

  constructor(read: (offset: number) => number, write: (offset: number, v: number) => void) {
    this.readSio = read
    this.writeSio = write
  }
  private bit(registers: readonly number[], kind: number, n: number) {
    this.writeSio(registers[kind] + (n & 32 ? HIGH : 0), 1 << (n & 31))
  }
  cdp() {
    return false
  }
  write(op1: number, crn: number, crm: number, op2: number, v: number) {
    const registers = crm >> 2 === 0 ? OUT : crm >> 2 === 1 ? ENABLE : null
    if (!registers || crn || op2 || crm & 2 || op1 === 4 || (op1 > 4 && crm & 1)) return false
    if (op1 > 4) this.bit(registers, op1 & 3, v)
    else this.writeSio(registers[op1] + (crm & 1 ? HIGH : 0), v)
    return true
  }
  read(op1: number, crn: number, crm: number, op2: number) {
    const from = [OUT[0], ENABLE[0], INPUT][crm >> 2]
    if (from === undefined || op1 || crn || op2 || crm & 2) return undefined
    return this.readSio(from + (crm & 1 ? HIGH : 0)) >>> 0
  }
  writePair(op1: number, crm: number, low: number, high: number) {
    const registers = crm === 0 ? OUT : crm === 4 ? ENABLE : null
    if (!registers || op1 > 11) return false
    const kind = op1 & 3
    if (op1 < 4) {
      this.writeSio(registers[kind], low)
      this.writeSio(registers[kind] + HIGH, high)
    } else if (op1 === 4) this.bit(registers, high & 1 ? 2 : 3, low)
    else if (op1 < 8) {
      if (high & 1) this.bit(registers, kind, low)
    } else this.writeSio(registers[kind] + (high & 1 ? HIGH : 0), low)
    return true
  }
  readPair(op1: number, crm: number): readonly [number, number] | undefined {
    const from = crm === 0 ? OUT[0] : crm === 4 ? ENABLE[0] : crm === 8 ? INPUT : undefined
    if (from === undefined || op1) return undefined
    return [this.readSio(from) >>> 0, this.readSio(from + HIGH) >>> 0]
  }
}
