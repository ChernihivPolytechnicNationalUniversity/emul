/**
 * The CH341A adapter as the PC's I²C/SPI master (src/sim/ch341.ts on src/schematic/components/
 * ch341a.ts): a write and a read through a repeated START to a 24C02 on the bench, the EEPROM's
 * ACK polling after a write seen as an address NACK, an address nobody answers, SPI in mode 0
 * with MOSI looped back to MISO, and nothing at all with the USB plug out.
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import type { Ch341State, MasterOp } from "@/sim/ch341"

function bench(opts: { loopback?: boolean } = {}) {
  const { doc, place, wire } = builder(GRID)
  const ad = place("usb-i2c-spi-ch341a", 2, 10)
  const ee = place("eeprom-24c", 40, 10, { value: "24C02" })
  const gnd = place("ground", 30, 30)
  // The bus's own 4.7 kΩ pull-ups to the adapter's VCC (3.3 V as shipped).
  for (const [pin, x] of [
    ["SDA", 28],
    ["SCL", 32],
  ] as const) {
    const r = place("resistor", x, 2, { value: "4.7 kΩ", power: "0.25" }, 90)
    wire(ad, "VCC", r, "1")
    wire(r, "2", ad, pin)
  }
  wire(ad, "SDA", ee, "SDA")
  wire(ad, "SCL", ee, "SCL")
  wire(ad, "VCC", ee, "VCC")
  wire(ee, "GND", gnd, "GND")
  wire(ad, "GND", gnd, "GND")
  for (const a of ["A0", "A1", "A2", "WP"]) wire(ee, a, gnd, "GND")
  if (opts.loopback) wire(ad, "MOSI", ad, "MISO")
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  let clock = 0
  loop.advance(0)
  const run = (ms: number) => {
    const end = clock + ms
    while (clock < end) {
      clock = Math.min(end, clock + 5)
      loop.advance(clock)
    }
  }
  run(20)
  let seq = 0
  /** Send one transfer and run until it is done; its result. */
  const send = (op: MasterOp, ms = 20) => {
    const n = ++seq
    loop.partCommand(ad.id, { send: op, seq: n })
    run(ms)
    const st = loop.snapshot()!.digital[ad.id] as Ch341State
    return st.results.find((r) => r.seq === n)!
  }
  return { loop, doc, ad, send, run }
}

const i2c = (o: Partial<Extract<MasterOp, { kind: "i2c" }>>): MasterOp => ({ kind: "i2c", addr: 0x50, write: [], read: 0, stop: true, khz: 100, ...o })

describe("the CH341A as I²C master", () => {
  it("writes a 24C02 and reads it back through a repeated START", () => {
    const b = bench()
    const w = b.send(i2c({ write: [0x10, 0xca, 0xfe] }), 1)
    expect(w).toMatchObject({ ok: true, read: [] })
    // At 100 kHz: START, three bytes of 9 clocks and a STOP take about 0.4 ms.
    expect(w.end - w.start).toBeGreaterThan(0.3e-3)
    expect(w.end - w.start).toBeLessThan(0.6e-3)
    // The write cycle (5 ms max): the EEPROM refuses its address meanwhile — ACK polling.
    const busy = b.send(i2c({ write: [0x10], read: 2 }), 1)
    expect(busy).toMatchObject({ ok: false, nack: { at: "address", rw: "write" } })
    b.run(10)
    const r = b.send(i2c({ write: [0x10], read: 2 }))
    expect(r).toMatchObject({ ok: true, read: [0xca, 0xfe] })
  })

  it("an address nobody answers is a NACK, and the bus ends with a STOP", () => {
    const b = bench()
    expect(b.send(i2c({ addr: 0x3c, write: [0x00] }))).toMatchObject({ ok: false, nack: { at: "address", rw: "write" }, read: [] })
    // The bus is free again: the next transfer runs.
    expect(b.send(i2c({ write: [0x00], read: 1 }))).toMatchObject({ ok: true })
  })

  it("400 kHz is four times quicker: the bits are clocked at the chip's rate, whatever the loop's step", () => {
    const b = bench()
    const slow = b.send(i2c({ write: [0x00], read: 4 }))
    const fast = b.send(i2c({ write: [0x00], read: 4, khz: 400 }))
    expect(fast.ok && slow.ok).toBe(true)
    // Seven bytes of 9 clocks (address and 00, address and four read), a START, a repeated START and a STOP: 66¼ periods, exactly.
    expect((slow.end - slow.start) / (fast.end - fast.start)).toBeCloseTo(4, 6)
    expect(slow.end - slow.start).toBeCloseTo(662.5e-6, 9)
  })
})

describe("the CH341A as SPI master", () => {
  it("mode 0, MOSI looped to MISO: what goes out comes back", () => {
    const b = bench({ loopback: true })
    const r = b.send({ kind: "spi", cs: 0, out: [0xa5, 0x3c], read: 1, hold: false, lsbFirst: false })
    expect(r).toMatchObject({ ok: true, in: [0xa5, 0x3c], read: [0xff] })
  })
})

describe("unplugged", () => {
  it("the PC does not see it: the transfer is refused, nothing moves", () => {
    const b = bench()
    b.loop.setParts({ ...b.doc.parts, [partKey(b.ad.id, "USB")]: { on: false } })
    b.run(5)
    expect(b.send(i2c({ write: [0] }))).toMatchObject({ ok: false, error: expect.stringContaining("unplugged") })
  })
})

describe("clock stretching", () => {
  it("a slave holding SCL after its ACK: the master waits for it, and the next byte starts when SCL rises", async () => {
    const { Ch341Master } = await import("@/sim/ch341")
    const m = new Ch341Master("u1")
    // The bus by hand: wired-AND with pull-ups; a slave at 0x50 that ACKs everything and holds SCL
    // low for 50 µs from the fall that ends its first ACK.
    const lines = { SDA: true, SCL: true }
    let slaveSda = true
    let slaveScl = true
    let falls = 0
    let releaseAt = Infinity
    let rose = 0
    const pending: { pin: string; level: boolean | null; time: number }[] = []
    // What the master drives as its edges are applied (its `drive` is the last it wrote, maybe ahead).
    const master: Record<string, boolean | null> = { SDA: null, SCL: null }
    const resolve = (time: number) => {
      for (const pin of ["SDA", "SCL"] as const) {
        const v = (master[pin] ?? true) && (pin === "SDA" ? slaveSda : slaveScl)
        if (v !== lines[pin]) {
          lines[pin] = v
          m.input(pin, v, time)
          if (pin === "SCL" && !v) {
            falls++
            // The START's fall, then clocks 1–8 the address and 9 its ACK: after the address's last fall the slave pulls SDA, after the ACK's it holds SCL.
            if (falls === 9) slaveSda = false
            if (falls === 10) {
              slaveSda = true
              slaveScl = false
              releaseAt = time + 50e-6
            }
            // The data byte's ACK: after its 8th bit (fall 18), let go after the ninth clock (fall 19).
            if (falls === 18) slaveSda = false
            if (falls === 19) slaveSda = true
          }
          if (pin === "SCL" && v && falls === 10) rose = time
        }
      }
    }
    m.command({ seq: 1, send: { kind: "i2c", addr: 0x50, write: [0xaa], read: 0, stop: true, khz: 100 } }, 0)
    for (let t = 20e-6; t < 2e-3; t += 20e-6) {
      m.tick(t)
      for (const e of m.out.splice(0)) pending.push(e)
      pending.sort((a, b) => a.time - b.time)
      // Apply edges up to now in time order, the slave's release among them.
      while (pending.length || releaseAt <= t) {
        const next = pending[0]
        if (releaseAt <= t && (!next || releaseAt <= next.time)) {
          slaveScl = true
          resolve(releaseAt)
          releaseAt = Infinity
          continue
        }
        if (!next || next.time > t) break
        pending.shift()
        if (next.pin in master) master[next.pin] = next.level
        resolve(next.time)
      }
    }
    const r = m.snapshot().results[0]
    expect(r).toMatchObject({ ok: true })
    // SCL came up when the slave let go, about 50 µs after the ACK's clock: the master's next clock waited for it.
    expect(rose).toBeGreaterThan(0)
    expect(r.end - r.start).toBeGreaterThan(0.2e-3 + 45e-6)
  })
})
