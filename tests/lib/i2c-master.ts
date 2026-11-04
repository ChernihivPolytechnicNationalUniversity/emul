/**
 * A bit-banged I²C master for driving one `DigitalPart` slave in unit tests: open-drain lines,
 * wired-AND with whatever the part drives, 100 kHz, the part's edges applied in time order.
 */
import type { DigitalPart } from "@/sim/digital-part"

export class I2cTestMaster {
  private t = 0
  private sdaOut = true
  private sclOut = true
  private partSda: boolean | null = null
  private partScl: boolean | null = null
  private sda = true
  private scl = true
  private readonly part: DigitalPart
  readonly half: number
  constructor(part: DigitalPart, half = 5e-6) {
    this.part = part
    this.half = half
    part.input("SDA", true, 0)
    part.input("SCL", true, 0)
  }

  get time() {
    return this.t
  }

  /** Let time pass (a write cycle). */
  wait(seconds: number) {
    this.t += seconds
  }

  private settle() {
    for (;;) {
      while (this.part.out.length) {
        const e = this.part.out.shift()!
        if (e.pin === "SDA") this.partSda = e.level
        if (e.pin === "SCL") this.partScl = e.level
      }
      const sda = this.sdaOut && this.partSda !== false
      const scl = this.sclOut && this.partScl !== false
      if (scl !== this.scl) {
        this.scl = scl
        this.part.input("SCL", scl, this.t)
      } else if (sda !== this.sda) {
        this.sda = sda
        this.part.input("SDA", sda, this.t)
      } else return
    }
  }
  private set(line: "sda" | "scl", level: boolean) {
    if (line === "sda") this.sdaOut = level
    else this.sclOut = level
    this.settle()
  }
  private step() {
    this.t += this.half / 2
  }

  start() {
    if (!this.scl) {
      this.set("sda", true)
      this.step()
      this.set("scl", true)
      this.step()
    }
    this.set("sda", false)
    this.step()
    this.set("scl", false)
    this.step()
  }

  stop() {
    this.set("sda", false)
    this.step()
    this.set("scl", true)
    this.step()
    this.set("sda", true)
    this.step()
  }

  private bit(out: boolean): boolean {
    this.set("sda", out)
    this.step()
    this.set("scl", true)
    this.step()
    const got = this.sda
    this.step()
    this.set("scl", false)
    this.step()
    return got
  }

  /** Send a byte; true when the slave acknowledged. */
  write(byte: number): boolean {
    for (let i = 7; i >= 0; i--) this.bit(((byte >> i) & 1) === 1)
    return !this.bit(true)
  }

  /** Read a byte and answer ACK (more to come) or NACK (last). */
  read(ack: boolean): number {
    let v = 0
    for (let i = 0; i < 8; i++) v = (v << 1) | (this.bit(true) ? 1 : 0)
    this.bit(!ack)
    return v
  }
}
