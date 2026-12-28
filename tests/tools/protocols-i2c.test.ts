/**
 * The I²C decoder on synthetic waveforms: what counts as an error. A master receiver ends a read
 * by NACKing the last byte (UM10204 §3.1.6, case 5) — that is the normal end, not a fault; a
 * NACK on an address, or on a byte the master wrote, is the slave refusing.
 */
import { describe, expect, it } from "vitest"
import { decodeI2c, type EdgeSeries } from "@/sim/protocols"

const HALF = 5e-6

/** Edge lists for SDA and SCL from a list of bus events, one SCL period per bit. */
function bus(events: ({ start: true } | { stop: true } | { byte: number; ack: boolean })[]) {
  const sda: [number, boolean][] = [[0, true]]
  const scl: [number, boolean][] = [[0, true]]
  let t = 10e-6
  let sdaLevel = true
  const setSda = (level: boolean) => {
    if (level !== sdaLevel) sda.push([t, level])
    sdaLevel = level
  }
  const bit = (level: boolean) => {
    setSda(level)
    t += HALF / 2
    scl.push([t, true])
    t += HALF
    scl.push([t, false])
    t += HALF / 2
  }
  for (const e of events) {
    if ("start" in e) {
      // SDA high with SCL high (a repeated START first lets SCL rise), then SDA falls, then SCL falls.
      setSda(true)
      t += HALF
      if (scl[scl.length - 1][1] === false) scl.push([t, true])
      t += HALF
      setSda(false)
      t += HALF
      scl.push([t, false])
      t += HALF
    } else if ("stop" in e) {
      setSda(false)
      t += HALF
      scl.push([t, true])
      t += HALF
      setSda(true)
      t += HALF
    } else {
      for (let i = 7; i >= 0; i--) bit(((e.byte >> i) & 1) === 1)
      bit(!e.ack)
    }
  }
  const series = (xs: [number, boolean][]): EdgeSeries => ({ times: Float64Array.from(xs.map((x) => x[0])), levels: Uint8Array.from(xs.map((x) => (x[1] ? 1 : 0))), count: xs.length, last: xs[xs.length - 1][1] })
  return { sda: series(sda), scl: series(scl), end: t + HALF }
}

describe("I²C decoder: errors", () => {
  it("a read ended with NACK on its last byte is not an error", () => {
    const b = bus([{ start: true }, { byte: (0x50 << 1) | 1, ack: true }, { byte: 0x41, ack: true }, { byte: 0x42, ack: false }, { stop: true }])
    const frames = decodeI2c(b.sda, b.scl, 0, b.end)
    expect.soft(frames.map((f) => f.text).join(" | ")).toBe("S | 0x50 R A | 0x41 'A' A | 0x42 'B' N | P")
    expect.soft(frames.filter((f) => f.kind === "error").map((f) => f.text), "no errors").toEqual([])
  })

  it("a NACKed address and a NACKed written byte are errors", () => {
    const b = bus([{ start: true }, { byte: 0x3d << 1, ack: false }, { stop: true }, { start: true }, { byte: 0x50 << 1, ack: true }, { byte: 0x10, ack: false }, { stop: true }])
    const frames = decodeI2c(b.sda, b.scl, 0, b.end)
    expect.soft(frames.filter((f) => f.kind === "error").map((f) => f.text)).toEqual(["0x3D W N", "0x10 N"])
  })
})
