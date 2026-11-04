/**
 * A bit-banged 1-Wire master for unit tests, with the Arduino OneWire library's timings
 * (OneWire.cpp: reset low 480 µs, sample at +70 µs, then 410 µs; write 1: low 10 µs + 55 µs;
 * write 0: low 65 µs + 5 µs; read: low 3 µs, sample at +10 µs, then 53 µs). Any number of slave
 * parts share the line, wired-AND with a pull-up; their drives take effect at their own times.
 * The line is recorded for the analyser's decoder.
 */
import type { DigitalEdge, DigitalPart } from "@/sim/digital-part"
import type { EdgeSeries } from "@/sim/protocols"

export type OneWireTiming = { resetLow: number; resetSample: number; resetRest: number; w1Low: number; w1Rest: number; w0Low: number; w0Rest: number; rLow: number; rSample: number; rRest: number }

export const ARDUINO_ONEWIRE: OneWireTiming = { resetLow: 480e-6, resetSample: 70e-6, resetRest: 410e-6, w1Low: 10e-6, w1Rest: 55e-6, w0Low: 65e-6, w0Rest: 5e-6, rLow: 3e-6, rSample: 10e-6, rRest: 53e-6 }

export class OneWireTestMaster {
  private t = 1e-3
  private own = true
  private level = true
  private readonly parts: DigitalPart[]
  private readonly drives = new Map<DigitalPart, boolean | null>()
  private future: { part: DigitalPart; e: DigitalEdge }[] = []
  readonly edges: [number, boolean][] = [[0, true]]
  readonly timing: OneWireTiming
  constructor(parts: DigitalPart[], timing: OneWireTiming = ARDUINO_ONEWIRE) {
    this.parts = parts
    this.timing = timing
    for (const p of parts) p.input("DQ", true, 0)
  }

  private take() {
    for (const part of this.parts)
      while (part.out.length) {
        const e = part.out.shift()!
        this.future = this.future.filter((f) => f.part !== part || f.e.time < e.time)
        if (e.time <= this.t + 1e-15) this.drives.set(part, e.level)
        else {
          let k = this.future.length
          while (k > 0 && this.future[k - 1].e.time > e.time) k--
          this.future.splice(k, 0, { part, e })
        }
      }
  }
  private resolve() {
    for (;;) {
      this.take()
      let l = this.own
      for (const d of this.drives.values()) if (d === false) l = false
      if (l === this.level) return
      this.level = l
      this.edges.push([this.t, l])
      for (const p of this.parts) p.input("DQ", l, this.t)
    }
  }
  /** Moves time on to `to`, applying the parts' drives as they fall due. */
  private advance(to: number) {
    for (;;) {
      this.take()
      const next = this.future.length ? this.future[0].e.time : Infinity
      if (next > to) break
      this.t = Math.max(this.t, next)
      const f = this.future.shift()!
      this.drives.set(f.part, f.e.level)
      this.resolve()
    }
    this.t = to
  }
  private pull(low: boolean) {
    this.own = !low
    this.resolve()
  }
  wait(s: number) {
    this.advance(this.t + s)
  }

  /** Reset; true when a presence pulse answered. */
  reset(): boolean {
    const tm = this.timing
    this.pull(true)
    this.wait(tm.resetLow)
    this.pull(false)
    this.wait(tm.resetSample)
    const present = !this.level
    this.wait(tm.resetRest)
    return present
  }
  writeBit(bit: boolean) {
    const tm = this.timing
    this.pull(true)
    this.wait(bit ? tm.w1Low : tm.w0Low)
    this.pull(false)
    this.wait(bit ? tm.w1Rest : tm.w0Rest)
  }
  readBit(): boolean {
    const tm = this.timing
    this.pull(true)
    this.wait(tm.rLow)
    this.pull(false)
    this.wait(tm.rSample - tm.rLow)
    const bit = this.level
    this.wait(tm.rRest)
    return bit
  }
  writeByte(b: number) {
    for (let i = 0; i < 8; i++) this.writeBit(((b >>> i) & 1) === 1)
  }
  readByte(): number {
    let v = 0
    for (let i = 0; i < 8; i++) if (this.readBit()) v |= 1 << i
    return v
  }

  /** AN187's search: every ROM on the line (or the alarming ones with 0xEC). */
  search(command = 0xf0): number[][] {
    const found: number[][] = []
    let lastDiscrepancy = -1
    let rom = new Array(64).fill(false)
    for (;;) {
      if (!this.reset()) return found
      this.writeByte(command)
      let lastZero = -1
      const next = [...rom]
      for (let i = 0; i < 64; i++) {
        const b = this.readBit()
        const nb = this.readBit()
        if (b && nb) return found
        let dir: boolean
        if (b !== nb) dir = b
        else {
          dir = i < lastDiscrepancy ? rom[i] : i === lastDiscrepancy
          if (!dir) lastZero = i
        }
        next[i] = dir
        this.writeBit(dir)
      }
      rom = next
      found.push(Array.from({ length: 8 }, (_, k) => rom.slice(k * 8, k * 8 + 8).reduce((v, bit, j) => v | ((bit ? 1 : 0) << j), 0)))
      lastDiscrepancy = lastZero
      if (lastDiscrepancy < 0) return found
    }
  }

  series(): EdgeSeries {
    return { times: Float64Array.from(this.edges.map((e) => e[0])), levels: Uint8Array.from(this.edges.map((e) => (e[1] ? 1 : 0))), count: this.edges.length, last: this.level }
  }
  get time() {
    return this.t
  }
}
