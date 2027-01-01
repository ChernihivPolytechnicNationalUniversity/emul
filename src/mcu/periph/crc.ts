/**
 * The CRC calculation unit. F4 (RM0090 §4, RM0383 §4, RM0368 §4): CRC-32 with the fixed
 * Ethernet polynomial 0x04C11DB7, initial value 0xFFFFFFFF, one 32-bit word per DR write,
 * MSB first, no reflection; CR.RESET reloads 0xFFFFFFFF. F7 (RM0385 §6): the same by default,
 * plus a programmable initial value (INIT) and polynomial (POL) of 7, 8, 16 or 32 bits
 * (CR.POLYSIZE), byte or halfword writes to DR that feed 8 or 16 bits, input bit reversal by
 * byte, halfword or word (CR.REV_IN) and output bit reversal (CR.REV_OUT).
 *
 * ST's PDM-to-PCM filter checks the chip by writing 0xF407A5C2 and expecting 0xB5E8B5CD: without
 * this block it silently outputs zeros.
 */
import { RegBlock, type RegDef } from "./regblock"

const CR_RESET = 1 << 0
const STORE_CYCLES = 2

/** Reverse the low `bits` bits of `v`. */
function reverse(v: number, bits: number): number {
  let r = 0
  for (let i = 0; i < bits; i++) r |= ((v >>> i) & 1) << (bits - 1 - i)
  return r >>> 0
}

/** Reverse the bits within each `group`-bit field of a `width`-bit value. */
function reverseIn(v: number, width: number, group: number): number {
  let r = 0
  for (let at = 0; at < width; at += group) r |= reverse((v >>> at) & ((1 << group) - 1 || 0xffffffff), group) << at
  return r >>> 0
}

export class Crc extends RegBlock {
  private readonly f7: boolean
  /** The running CRC, `size` bits wide. */
  private crc = 0xffffffff
  /** True while the AHB clock (RCC AHB1ENR.CRCEN) is on; with it off the block ignores the bus. */
  clocked: () => boolean = () => true
  private lateReset: { at: number; previous: number } | null = null
  resetLandsLate?: { now: () => number; report: (what: string) => void }

  constructor(f7: boolean) {
    const defs: RegDef[] = [
      { name: "DR", offset: 0x00, reset: 0xffffffff },
      { name: "IDR", offset: 0x04, rw: 0xff },
      f7 ? { name: "CR", offset: 0x08, rw: 0xf9 } : { name: "CR", offset: 0x08, rw: 0x01 },
    ]
    if (f7) defs.push({ name: "INIT", offset: 0x10, reset: 0xffffffff }, { name: "POL", offset: 0x14, reset: 0x04c11db7 })
    super("CRC", 0x40023000, 0x400, defs)
    this.f7 = f7
  }

  reset() {
    super.reset()
    this.crc = 0xffffffff
    this.lateReset = null
  }

  private cr() {
    return this.regs[0x08 >>> 2]
  }
  /** Polynomial width in bits: 32 on F4; POLYSIZE 00/01/10/11 → 32/16/8/7 on F7. */
  private polySize() {
    return this.f7 ? [32, 16, 8, 7][(this.cr() >>> 3) & 3] : 32
  }
  private mask() {
    const n = this.polySize()
    return n === 32 ? 0xffffffff : (1 << n) - 1
  }

  private feed(data: number, width: number) {
    const n = this.polySize()
    const mask = this.mask()
    const poly = (this.f7 ? this.regs[0x14 >>> 2] : 0x04c11db7) & mask
    if (this.f7) {
      // REV_IN 01: by byte, 10: by halfword, 11: by word (a narrower write reverses within itself).
      const rev = (this.cr() >>> 5) & 3
      if (rev) data = reverseIn(data, width, Math.min(width, rev === 1 ? 8 : rev === 2 ? 16 : 32))
    }
    let crc = this.crc
    for (let i = width - 1; i >= 0; i--) {
      const bit = ((crc >>> (n - 1)) ^ (data >>> i)) & 1
      crc = ((crc << 1) & mask) >>> 0
      if (bit) crc = (crc ^ poly) >>> 0
    }
    this.crc = crc
  }

  private out() {
    const n = this.polySize()
    return this.f7 && this.cr() & 0x80 ? reverse(this.crc, n) : this.crc
  }

  read(offset: number, size: 1 | 2 | 4): number {
    if (!this.clocked()) return 0
    return super.read(offset, size)
  }

  write(offset: number, value: number, size: 1 | 2 | 4): void {
    if (!this.clocked()) return
    if ((offset & ~3) === 0 && this.f7 && size !== 4) {
      // F7 DR takes 8- and 16-bit writes as 8- and 16-bit data (RM0385 §6.4.1).
      this.feed(value & (size === 1 ? 0xff : 0xffff), size * 8)
      this.changes++
      return
    }
    super.write(offset, value, size)
  }

  protected onRead(d: RegDef, current: number): number {
    if (d.name !== "DR") return current
    return this.missedByReset()?.previous ?? this.out()
  }
  protected peekValue(d: RegDef, current: number): number {
    return d.name === "DR" ? this.out() : current
  }

  private missedByReset() {
    const reset = this.lateReset
    if (!reset) return null
    this.lateReset = null
    const elapsed = this.resetLandsLate!.now() - reset.at
    if (elapsed <= 0 || elapsed > STORE_CYCLES) return null
    this.resetLandsLate!.report("CRC_DR accessed in the instruction after CRC_CR.RESET: a read returns the previous value, a written word is lost (measured on a NUCLEO-F446RE, not in ES0298)")
    return reset
  }

  protected onWrite(d: RegDef, next: number, _old: number, written: number): number | void {
    if (d.name === "DR") {
      if (!this.missedByReset()) this.feed(written >>> 0, 32)
      return this.out()
    }
    if (d.name === "CR" && next & CR_RESET) {
      // RESET reloads the initial value and clears itself.
      if (this.resetLandsLate) this.lateReset = { at: this.resetLandsLate.now(), previous: this.out() }
      this.crc = (this.f7 ? this.regs[0x10 >>> 2] : 0xffffffff) & this.mask()
      return next & ~CR_RESET
    }
  }
}
