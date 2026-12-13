/**
 * A bit-banged I²C master for driving one `DigitalPart` slave in unit tests: open-drain lines,
 * wired-AND with whatever the part drives, 100 kHz. The part's drives take effect at their own
 * times (a slave stretching SCL until later), and the master honours clock stretching: after
 * releasing SCL it waits until the line is really high before it goes on (UM10204 §3.1.9).
 */
import type { DigitalEdge, DigitalPart } from "@/sim/digital-part"

export class I2cTestMaster {
  private t = 0
  private sdaOut = true
  private sclOut = true
  private partSda: boolean | null = null
  private partScl: boolean | null = null
  private sda = true
  private scl = true
  /** Part drives timed after `t`, in time order. */
  private future: DigitalEdge[] = []
  private readonly part: DigitalPart
  readonly half: number
  /** How long the master waited on stretched clocks, in total. */
  stretched = 0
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
    this.advance(this.t + seconds)
  }

  /** Moves time on to `to`, applying the part's drives as they fall due. */
  private advance(to: number) {
    for (;;) {
      this.take()
      const next = this.future.length ? this.future[0].time : Infinity
      if (next > to) break
      this.t = Math.max(this.t, next)
      const e = this.future.shift()!
      if (e.pin === "SDA") this.partSda = e.level
      if (e.pin === "SCL") this.partScl = e.level
      this.resolve()
    }
    this.t = to
  }

  /** The part's new drives: due ones now, later ones queued (a new drive on a pin re-plans it). */
  private take() {
    while (this.part.out.length) {
      const e = this.part.out.shift()!
      this.future = this.future.filter((f) => f.pin !== e.pin || f.time < e.time)
      if (e.time <= this.t + 1e-15) {
        if (e.pin === "SDA") this.partSda = e.level
        if (e.pin === "SCL") this.partScl = e.level
      } else {
        let k = this.future.length
        while (k > 0 && this.future[k - 1].time > e.time) k--
        this.future.splice(k, 0, e)
      }
    }
  }

  private resolve() {
    for (;;) {
      this.take()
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
    this.resolve()
    // Released SCL held low by the slave: wait for it (with a 10 ms bound for a stuck bus).
    if (line === "scl" && level && !this.scl) {
      const from = this.t
      while (!this.scl && this.future.length && this.future[0].time < from + 10e-3) this.advance(this.future[0].time)
      this.stretched += this.t - from
    }
  }
  private step() {
    this.advance(this.t + this.half / 2)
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
