import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { partKey, pinKey, type PlacedObject } from "@/schematic/types"
import { ttlCounter, ttlFullAdder } from "@/schematic/examples/ttl"
import { LogicStore } from "@/components/logic/logic-store"
import { SimLoop } from "@/sim/loop"
import type { TimingSettings } from "@/sim/timing"
import { pinPartition } from "../lib/pin-partition"
import { COUNTER_TIMING, DECODER_GLYPHS, FLIP_FLOP_TIMING, GATE_SPECS, LsCounter, LsDecoder, LsFlipFlops, LsGates, SEGMENTS, type GatePart, type TtlChip, type TtlSnapshot } from "@/sim/ttl"

/**
 * The 74LS parts (src/sim/ttl.ts, src/schematic/components/ttl.ts) against their TI datasheets:
 * the logic and timing on the models themselves, the pins' voltages and currents on the bench.
 */

const NS = 1e-9
const US = 1e-6

/** Powered at 5 V with nothing wired: every input open, so high, as a fresh chip on the bench. */
function on<T extends TtlChip>(chip: T): T {
  chip.senseSupply(5, () => NaN, 0)
  chip.out.length = 0
  return chip
}
const take = (chip: TtlChip) => chip.out.splice(0)
const snap = (chip: TtlChip) => chip.snapshot()
const warned = (chip: TtlChip, re: RegExp) => snap(chip).warnings.some((w) => re.test(w))
/** A pulse low then back high: a falling edge at `t`, the rising one `width` later. */
function low(chip: TtlChip, pin: string, t: number, width = 100 * NS) {
  chip.input(pin, false, t)
  chip.input(pin, true, t + width)
}

describe("74LS gates", () => {
  const FN: Record<GatePart, (a: boolean, b: boolean) => boolean> = {
    "74LS00": (a, b) => !(a && b),
    "74LS08": (a, b) => a && b,
    "74LS32": (a, b) => a || b,
    "74LS86": (a, b) => a !== b,
    "74LS04": (a) => !a,
  }

  it.each(Object.keys(FN) as GatePart[])("%s follows its function table on every gate", (part) => {
    const c = on(new LsGates("U1", part))
    const single = part === "74LS04"
    let t = US
    for (let g = 1; g <= (single ? 6 : 4); g++)
      for (const a of [false, true])
        for (const b of single ? [false] : [false, true]) {
          t += US
          c.input(`${g}A`, a, t)
          if (!single) c.input(`${g}B`, b, t)
          expect(c.drive(`${g}Y`), `${part} gate ${g}: A=${+a} B=${+b}`).toBe(FN[part](a, b))
        }
  })

  it("switches after the typical tPLH and tPHL, the 7486's depending on the other input", () => {
    for (const part of ["74LS00", "74LS08", "74LS32", "74LS04"] as const) {
      const c = on(new LsGates("U1", part))
      if (part === "74LS32") c.input("1B", false, US / 2)
      take(c)
      const { rise, fall } = GATE_SPECS[part].delays
      for (const [t, level] of [[2 * US, false], [3 * US, true]] as const) {
        c.input("1A", level, t)
        const y = take(c).filter((e) => e.pin === "1Y")
        expect(y, part).toHaveLength(1)
        expect((y[0].time - t) / NS, `${part} to ${y[0].level ? "high" : "low"}`).toBeCloseTo((y[0].level ? rise : fall) / NS, 6)
      }
    }
    // SDLS124 p4: 12/10 ns with the other input low, 20/13 ns with it high.
    const x = on(new LsGates("U1", "74LS86"))
    x.input("1B", false, US)
    expect((take(x).find((e) => e.pin === "1Y")!.time - US) / NS, "1B falls with 1A high: Y rises").toBeCloseTo(20, 6)
    x.input("1B", true, 2 * US)
    expect((take(x).find((e) => e.pin === "1Y")!.time - 2 * US) / NS, "1B rises with 1A high: Y falls").toBeCloseTo(13, 6)
    x.input("1A", false, 3 * US)
    expect((take(x).find((e) => e.pin === "1Y")!.time - 3 * US) / NS, "1A falls with 1B high: Y rises").toBeCloseTo(20, 6)
    x.input("1B", false, 4 * US)
    expect((take(x).find((e) => e.pin === "1Y")!.time - 4 * US) / NS, "1B falls with 1A low: Y falls").toBeCloseTo(10, 6)
    x.input("1B", true, 5 * US)
    expect((take(x).find((e) => e.pin === "1Y")!.time - 5 * US) / NS, "1B rises with 1A low: Y rises").toBeCloseTo(12, 6)
  })

  it("withdraws an edge still on its way when the input returns first: a pulse under the delay vanishes", () => {
    const c = on(new LsGates("U1", "74LS00"))
    c.input("1A", false, US)
    c.input("1A", true, US + 4 * NS)
    // The rise planned for 9 ns is answered by the old level at once; the loop drops the rise.
    expect(take(c)).toEqual([
      { pin: "1Y", level: true, time: US + 9 * NS },
      { pin: "1Y", level: false, time: US + 4 * NS },
    ])
    expect(c.drive("1Y")).toBe(false)
    // A pulse longer than the delay goes through, delayed.
    c.input("1A", false, 2 * US)
    c.input("1A", true, 2 * US + 30 * NS)
    expect(take(c)).toEqual([
      { pin: "1Y", level: true, time: 2 * US + 9 * NS },
      { pin: "1Y", level: false, time: 2 * US + 40 * NS },
    ])
  })

  it("reads open inputs as high", () => {
    for (const part of Object.keys(FN) as GatePart[]) {
      const c = on(new LsGates("U1", part))
      expect(c.drive("1Y"), part).toBe(FN[part](true, true))
      expect(snap(c).inputs.every((i) => i.level), part).toBe(true)
    }
  })

  it("says so when a used gate's input is left open, and not for a gate nobody wired", () => {
    const c = on(new LsGates("U1", "74LS00"))
    c.senseSupply(5, (pin) => (pin === "1Y" || pin === "1B" ? 0 : NaN), US)
    expect(warned(c, /1A is not connected/)).toBe(true)
    expect(warned(c, /2A is not connected/)).toBe(false)
  })

  it("powers up from about 3.5 V and warns outside 4.75–5.25 V", () => {
    const c = new LsGates("U1", "74LS04")
    c.reset()
    c.senseSupply(3.4, () => NaN, 0)
    expect(snap(c).powered).toBe(false)
    expect(c.drive("1Y")).toBeNull()
    c.senseSupply(3.6, () => NaN, US)
    expect(snap(c).powered).toBe(true)
    expect(c.drive("1Y")).toBe(false)
    expect(warned(c, /below the 4\.75 V minimum/)).toBe(true)
    c.senseSupply(5.5, () => NaN, 2 * US)
    expect(warned(c, /above the 5\.25 V maximum/)).toBe(true)
    c.senseSupply(3.0, () => NaN, 3 * US)
    expect(snap(c).powered).toBe(false)
    expect(c.drive("1Y")).toBeNull()
  })

  it("wakes its gates one by one within a nanosecond of power-up, differently each power-up", () => {
    for (const part of ["74LS00", "74LS04"] as const) {
      const c = new LsGates("U1", part)
      c.reset()
      const wakes = (t: number) => {
        c.senseSupply(5, () => NaN, t)
        return take(c).map((e) => e.time - t)
      }
      const first = wakes(US)
      expect(first.length, part).toBe(part === "74LS04" ? 6 : 4)
      const sorted = [...first].sort((a, b) => a - b)
      expect(sorted[0], part).toBeGreaterThanOrEqual(0)
      expect(sorted.at(-1)!, part).toBeLessThan(NS)
      for (let i = 1; i < sorted.length; i++) expect(sorted[i] - sorted[i - 1], `${part}: two gates awake together`).toBeGreaterThan(0.08 * NS)
      c.senseSupply(0, () => NaN, 2 * US)
      take(c)
      expect(wakes(3 * US), part).not.toEqual(first)
    }
  })
})

describe("74LS74 D flip-flop", () => {
  const t74 = FLIP_FLOP_TIMING["74LS74"]
  const cleared = () => {
    const c = on(new LsFlipFlops("U1", "74LS74"))
    low(c, "1CLR", US)
    take(c)
    return c
  }

  it("takes D on the rising clock edge and holds it otherwise", () => {
    const c = cleared()
    expect(c.drive("1Q")).toBe(false)
    expect(c.drive("1QN")).toBe(true)
    c.input("1D", true, 2 * US)
    c.input("1CLK", false, 3 * US)
    expect(c.drive("1Q"), "a falling edge does nothing").toBe(false)
    c.input("1CLK", true, 4 * US)
    expect(c.drive("1Q")).toBe(true)
    expect(c.drive("1QN")).toBe(false)
    c.input("1D", false, 5 * US)
    expect(c.drive("1Q"), "D alone does nothing").toBe(true)
    low(c, "1CLK", 6 * US)
    expect(c.drive("1Q")).toBe(false)
    expect(c.drive("2Q"), "the other flip-flop is its own").not.toBeNull()
  })

  it("sets and clears at once through PRE and CLR, and both low drive Q and Q̄ high", () => {
    const c = cleared()
    c.input("1PRE", false, 2 * US)
    const e = take(c)
    expect(e.find((x) => x.pin === "1Q")).toEqual({ pin: "1Q", level: true, time: 2 * US + t74.rise })
    expect(e.find((x) => x.pin === "1QN")).toEqual({ pin: "1QN", level: false, time: 2 * US + t74.fall })
    low(c, "1CLK", 3 * US)
    expect(c.drive("1Q"), "the clock is ignored while PRE is low").toBe(true)
    c.input("1CLR", false, 4 * US)
    expect([c.drive("1Q"), c.drive("1QN")]).toEqual([true, true])
    expect(snap(c).state[0].value).toBe("both forced high")
    c.input("1PRE", true, 5 * US)
    c.input("1CLR", true, 5 * US)
    expect(warned(c, /went high together/)).toBe(true)
  })

  it("follows the typical delays: 13 ns to high, 25 ns to low", () => {
    const c = cleared()
    c.input("1D", true, 2 * US)
    c.input("1CLK", false, 3 * US)
    take(c)
    c.input("1CLK", true, 4 * US)
    const e = take(c)
    expect(e.find((x) => x.pin === "1Q")!.time - 4 * US).toBeCloseTo(13 * NS, 15)
    expect(e.find((x) => x.pin === "1QN")!.time - 4 * US).toBeCloseTo(25 * NS, 15)
  })

  it("warns on setup, hold, pulse widths and clocks past 25 MHz", () => {
    let c = cleared()
    c.input("1D", false, 1.5 * US)
    c.input("1CLK", false, 2 * US)
    c.input("1D", true, 3 * US - 10 * NS)
    c.input("1CLK", true, 3 * US)
    expect(warned(c, /1D changed 10 ns before/)).toBe(true)
    c.input("1D", false, 3 * US + 2 * NS)
    expect(warned(c, /1D changed 2 ns after the clock edge/)).toBe(true)
    c.input("1CLK", false, 3 * US + 10 * NS)
    expect(warned(c, /1CLK was high for 10 ns/)).toBe(true)
    c.input("1CLK", true, 3 * US + 30 * NS)
    expect(warned(c, /faster than the 25 MHz/)).toBe(true)
    c = cleared()
    c.input("1PRE", false, 2 * US)
    c.input("1PRE", true, 2 * US + 10 * NS)
    expect(warned(c, /\/1PRE was low for 10 ns/)).toBe(true)
    c = cleared()
    c.input("1D", true, 2 * US)
    c.input("1CLK", false, 3 * US)
    c.input("1CLK", true, 4 * US)
    expect(snap(c).warnings).toEqual([])
    expect(t74.setup).toBe(20 * NS)
  })

  it("wakes in a state of its own, different chip to chip, the same for the same chip", () => {
    const state = (id: string) => {
      const c = on(new LsFlipFlops(id, "74LS74"))
      return `${+c.drive("1Q")!}${+c.drive("2Q")!}`
    }
    const states = new Set(Array.from({ length: 16 }, (_, k) => state(`U${k}`)))
    expect(states.size).toBeGreaterThan(1)
    expect(state("U3")).toBe(state("U3"))
  })
})

describe("74LS76 J-K flip-flop", () => {
  const cleared = () => {
    const c = on(new LsFlipFlops("U1", "74LS76"))
    low(c, "1CLR", US)
    take(c)
    return c
  }
  const clock = (c: TtlChip, t: number) => low(c, "1CLK", t)

  it("acts on the falling clock edge: J and K high toggle, one of them sets or resets, both low hold", () => {
    const c = cleared()
    // Open J and K read high: it toggles.
    clock(c, 2 * US)
    expect(c.drive("1Q")).toBe(true)
    clock(c, 3 * US)
    expect(c.drive("1Q")).toBe(false)
    c.input("1K", false, 4 * US)
    clock(c, 5 * US)
    expect(c.drive("1Q"), "J alone sets").toBe(true)
    clock(c, 6 * US)
    expect(c.drive("1Q"), "and keeps it set").toBe(true)
    c.input("1J", false, 7 * US)
    clock(c, 8 * US)
    expect(c.drive("1Q"), "both low hold").toBe(true)
    c.input("1K", true, 9 * US)
    clock(c, 10 * US)
    expect(c.drive("1Q"), "K alone resets").toBe(false)
    c.input("1CLK", false, 11 * US)
    expect(c.drive("1Q")).toBe(false)
    c.input("1J", true, 12 * US)
    c.input("1K", false, 12 * US)
    c.input("1CLK", true, 13 * US)
    expect(c.drive("1Q"), "a rising edge does nothing").toBe(false)
  })

  it("switches 15 ns after the edge, and PRE and CLR at once", () => {
    const c = cleared()
    c.input("1CLK", false, 2 * US)
    const e = take(c)
    expect(e.find((x) => x.pin === "1Q")).toEqual({ pin: "1Q", level: true, time: 2 * US + 15 * NS })
    c.input("1CLR", false, 3 * US)
    expect(take(c).find((x) => x.pin === "1Q")).toEqual({ pin: "1Q", level: false, time: 3 * US + 15 * NS })
  })

  it("warns when the clock comes too soon after CLR or PRE lets go, or J changes too late", () => {
    const c = cleared()
    c.input("1CLR", false, 2 * US)
    c.input("1CLR", true, 3 * US)
    c.input("1CLK", false, 3 * US + 10 * NS)
    expect(warned(c, /\/1CLR went high 10 ns before the clock edge; it needs 20 ns/)).toBe(true)
    c.input("1CLK", true, 4 * US)
    c.input("1J", false, 5 * US - 5 * NS)
    c.input("1CLK", false, 5 * US)
    expect(warned(c, /1J changed 5 ns before 1CLK; it needs 20 ns/)).toBe(true)
  })
})

describe("74LS90 and 74LS93 counters", () => {
  /** Powered with the reset inputs already low (open they read high and hold the count): it wakes at a count of its own. */
  function counting(part: "74LS90" | "74LS93", id = "U1") {
    const c = new LsCounter(id, part)
    for (const r of part === "74LS90" ? ["R01", "R02", "R91", "R92"] : ["R01", "R02"]) c.input(r, false, 0)
    return on(c)
  }
  /** Both R0 high for 50 ns from `t`. */
  function zero(c: LsCounter, t: number) {
    c.input("R01", true, t)
    c.input("R02", true, t)
    c.input("R01", false, t + 50 * NS)
    take(c)
  }
  /** One count with QA wired to CKB, as the sheet's BCD and binary counts are made. */
  function count(c: LsCounter, t: number) {
    const qa = c.drive("QA")
    low(c, "CKA", t)
    if (qa && !c.drive("QA")) low(c, "CKB", t + 20 * NS)
  }

  it("holds 9 while both R9 are high and 0 while both R0 are, R9 first; open ones read high", () => {
    const c = on(new LsCounter("U1", "74LS90"))
    expect(c.count(), "everything open: R9 holds it at 9").toBe(9)
    c.input("R91", false, US)
    expect(c.count(), "R0 both open").toBe(0)
    low(c, "CKA", 2 * US)
    expect(c.count(), "no count while held").toBe(0)
    const d = on(new LsCounter("U2", "74LS93"))
    expect(d.count()).toBe(0)
  })

  it("counts 0–9 in BCD, and 0–15 in binary, with QA wired to CKB", () => {
    const c = counting("74LS90")
    zero(c, US)
    expect(c.count()).toBe(0)
    const seen: number[] = []
    for (let n = 0; n < 20; n++) {
      count(c, (2 + n) * US)
      seen.push(c.count())
    }
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0])
    const b = counting("74LS93")
    zero(b, US)
    const bin: number[] = []
    for (let n = 0; n < 16; n++) {
      count(b, (2 + n) * US)
      bin.push(b.count())
    }
    expect(bin).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 0])
  })

  it("divides by ten with a square QA in bi-quinary, QD wired to CKA", () => {
    const c = counting("74LS90")
    zero(c, US)
    const qa: boolean[] = []
    for (let n = 0; n < 10; n++) {
      const qd = c.drive("QD")
      low(c, "CKB", (2 + n) * US)
      if (qd && !c.drive("QD")) low(c, "CKA", (2 + n) * US + 30 * NS)
      qa.push(c.drive("QA")!)
    }
    expect(qa.map(Number).join("")).toBe("0000111110")
  })

  it("counts on falling edges only", () => {
    const c = counting("74LS93", "U7")
    const n = c.count()
    c.input("CKA", false, US)
    expect(c.count()).toBe(n ^ 1)
    c.input("CKA", true, 2 * US)
    expect(c.count()).toBe(n ^ 1)
  })

  it("finds its way back from the states outside the decade, as its logic diagram does", () => {
    // QD QC QB = 101 → 010, 110 → 010, 111 → 000 on the next CKB edge.
    const want: Record<number, number> = { 5: 2, 6: 2, 7: 0 }
    const found = new Set<number>()
    for (let k = 0; k < 400 && found.size < 3; k++) {
      const c = counting("74LS90", `U${k}`)
      const quinary = c.count() >> 1
      if (!(quinary in want) || found.has(quinary)) continue
      found.add(quinary)
      low(c, "CKB", US)
      expect(c.count() >> 1, `from ${quinary.toString(2)}`).toBe(want[quinary])
    }
    expect([...found].sort()).toEqual([5, 6, 7])
  })

  it("ripples with the typical delays of each output, and resets with its own", () => {
    const t90 = COUNTER_TIMING["74LS90"]
    const c = counting("74LS90")
    zero(c, US / 2)
    c.input("R91", true, US)
    c.input("R92", true, US)
    const nine = take(c)
    expect(nine.find((e) => e.pin === "QA")).toEqual({ pin: "QA", level: true, time: US + t90.set9.rise })
    expect(nine.find((e) => e.pin === "QD")).toEqual({ pin: "QD", level: true, time: US + t90.set9.rise })
    c.input("R91", false, 2 * US)
    c.input("R01", true, 3 * US)
    c.input("R02", true, 3 * US)
    const cleared = take(c)
    expect(cleared.find((e) => e.pin === "QD")).toEqual({ pin: "QD", level: false, time: 3 * US + t90.reset })
    c.input("R01", false, 4 * US)
    // 0 → 1 → 2 → 3 on CKB alone (the quinary section): then 3 → 4 drops QB and QC and raises QD.
    for (let k = 0; k < 3; k++) low(c, "CKB", (5 + k) * US)
    take(c)
    c.input("CKB", false, 10 * US)
    const e = take(c)
    const at = (pin: string) => e.find((x) => x.pin === pin)!.time - 10 * US
    expect(at("QB")).toBeCloseTo(t90.b.QB.fall, 15)
    expect(at("QC")).toBeCloseTo(t90.b.QC.fall, 15)
    expect(at("QD")).toBeCloseTo(t90.b.QD.rise, 15)
    const b = counting("74LS93")
    zero(b, US)
    for (let k = 0; k < 3; k++) low(b, "CKB", (3 + k) * US)
    take(b)
    b.input("CKB", false, 10 * US)
    expect(take(b).find((x) => x.pin === "QD")!.time - 10 * US, "the '93's QD ripples through QC").toBeCloseTo(34 * NS, 15)
  })

  it("warns on short pulses, a count too soon after reset, and counting past fmax", () => {
    const c = counting("74LS90")
    c.input("CKA", false, US)
    c.input("CKA", true, US + 10 * NS)
    expect(warned(c, /CKA was low for 10 ns; the datasheet asks for 15 ns/)).toBe(true)
    c.input("R01", true, 2 * US)
    c.input("R02", true, 2 * US)
    c.input("R01", false, 2 * US + 20 * NS)
    expect(warned(c, /R0\(1\) was high for 20 ns; the datasheet asks for 30 ns/)).toBe(true)
    c.input("CKA", false, 2 * US + 30 * NS)
    expect(warned(c, /fell 10 ns after the reset let go; it needs 25 ns/)).toBe(true)
    c.input("CKB", false, 3 * US)
    c.input("CKB", true, 3 * US + 30 * NS)
    c.input("CKB", false, 3 * US + 60 * NS)
    expect(warned(c, /CKB counts faster than the 16 MHz/)).toBe(true)
    expect(warned(c, /CKB was (low|high)/), "30 ns each way is wide enough").toBe(false)
  })
})

describe("74LS47 decoder", () => {
  const decoder = () => on(new LsDecoder("U1"))
  const set = (c: LsDecoder, code: number, t: number) => {
    for (const [k, pin] of ["A", "B", "C", "D"].entries()) c.input(pin, ((code >> k) & 1) === 1, t)
  }

  it("lights the segments of its function table for every code, 10–15 included", () => {
    const c = decoder()
    const shown: string[] = []
    for (let code = 0; code < 16; code++) {
      set(c, code, (1 + code) * US)
      shown.push(c.lit())
    }
    expect(shown).toEqual([...DECODER_GLYPHS])
    expect(DECODER_GLYPHS.slice(0, 10)).toEqual(["abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "cdefg", "abc", "abcdefg", "abcfg"])
  })

  it("blanks on BI, blanks a 0 on RBI and says so on RBO, and lights all on LT", () => {
    const c = decoder()
    set(c, 0, US)
    expect(c.lit()).toBe("abcdef")
    c.input("RBI", false, 2 * US)
    expect(c.lit(), "RBI low and a 0: blank").toBe("")
    expect(c.drive("BIRBO"), "RBO pulled low").toBe(false)
    set(c, 5, 3 * US)
    c.input("BIRBO", true, 3 * US + 100 * NS)
    expect(c.drive("BIRBO"), "a 5 is shown: RBO let go").toBeNull()
    expect(c.lit()).toBe("acdfg")
    c.input("BIRBO", false, 4 * US)
    expect(c.lit(), "BI low blanks anything").toBe("")
    c.input("BIRBO", true, 5 * US)
    c.input("LT", false, 6 * US)
    expect(c.lit(), "lamp test").toBe("abcdefg")
    expect(snap(c).state.find((r) => r.label === "Shows")?.value).toBe("8 (lamp test)")
  })

  it("answers 100 ns after the code changes, the sheet's maximum", () => {
    const c = decoder()
    set(c, 0, US / 2)
    take(c)
    c.input("A", true, US)
    const e = take(c)
    expect(e.map((x) => x.pin).sort(), "0 → 1 puts out a, d, e and f").toEqual(["a", "d", "e", "f"])
    for (const x of e) {
      expect(x.level).toBeNull()
      expect(x.time - US).toBeCloseTo(100 * NS, 15)
    }
  })

  it("leaves LT, RBI and BI/RBO open without a word, as the sheet allows", () => {
    const c = decoder()
    c.senseSupply(5, (pin) => (SEGMENTS.includes(pin as never) || ["A", "B", "C", "D"].includes(pin) ? 1 : NaN), US)
    expect(snap(c).warnings).toEqual([])
  })
})

// --- on the bench ---------------------------------------------------------------------------

/** Runs the loop on until its own time reaches `seconds` (the wall clock it is handed runs whole steps). */
function runner(loop: SimLoop) {
  let clock = 0
  loop.advance(0)
  return (seconds: number) => {
    for (;;) {
      loop.advance((clock += 0.02))
      const s = loop.snapshot()!
      if (s.time >= seconds) return s
    }
  }
}
const runTo = (loop: SimLoop, seconds: number) => runner(loop)(seconds)

type End = "gnd" | "vcc" | { ohms: number; to: "gnd" | "vcc" } | { volts: number }

/**
 * The chip on its own supply, and on each pin named what it is tied to, on the pin's own row: a
 * ground or a +5 V rail symbol, a resistor to one, or a source. No wire crosses another row, so
 * no wire runs through a pin it should not touch.
 */
function bench(def: string, ends: Record<string, End>, volts = 5) {
  const b = builder(GRID)
  const X = 20
  const Y = 10
  const u = b.place(def, X, Y)
  const at = Object.fromEntries(getDef(def)!.pins.map((p) => [p.id, { x: X + p.x, y: Y + p.y, left: p.side === "left" }]))
  const ground = (x: number, y: number) => b.place("ground", x - 1, y)
  const rail = (x: number, y: number) => b.place("supply", x - 1, y - 2, { value: "+5V", voltage: "5 V" })
  // The supply: its + up and over to VCC, its − on a ground; GND on a ground of its own.
  const src = b.place("dc-source", at.VCC.x + 5, Y - 8, { value: `${volts} V`, rint: "0.01 Ω", imax: "3 A" })
  b.wire(src, "+", u, "VCC", [[at.VCC.x + 6, Y - 10], [at.VCC.x, Y - 10]])
  ground(at.VCC.x + 6, Y - 4)
  ground(at.GND.x, at.GND.y)
  for (const [pin, end] of Object.entries(ends)) {
    const p = at[pin]
    const out = (cells: number) => p.x + (p.left ? -cells : cells)
    if (end === "gnd" || end === "vcc") {
      const x = out(3)
      b.wire(u, pin, end === "gnd" ? ground(x, p.y) : rail(x, p.y), end === "gnd" ? "GND" : "V")
    } else if ("volts" in end) {
      const s = b.place("dc-source", out(4) - 1, p.y, { value: `${end.volts} V`, rint: "0.01 Ω", imax: "3 A" })
      b.wire(u, pin, s, "+")
      ground(out(4), p.y + 4)
    } else {
      const r = b.place("resistor", p.left ? out(7) : out(3), p.y - 1, { value: `${end.ohms} Ω` })
      b.wire(u, pin, r, p.left ? "2" : "1")
      const x = out(7)
      if (end.to === "gnd") ground(x, p.y)
      else rail(x, p.y)
    }
  }
  const loop = new SimLoop()
  loop.setDoc(b.doc)
  loop.setParts(b.doc.parts)
  loop.setLogic(true)
  loop.setRunning(true)
  let clock = 0
  loop.advance(clock)
  const run = (ms: number) => {
    const end = clock + ms
    while (clock < end) loop.advance((clock = Math.min(end, clock + 5)))
    return loop.snapshot()!
  }
  const s = run(10)
  return {
    u,
    run,
    s,
    v: (pin: string) => s.pinVoltage[pinKey(u.id, pin)],
    i: (pin: string) => s.pinCurrent[pinKey(u.id, pin)],
    chip: () => s.digital[u.id] as TtlSnapshot,
  }
}

const QUAD_IN = ["1A", "1B", "2A", "2B", "3A", "3B", "4A", "4B"]
const all = (pins: readonly string[], end: End) => Object.fromEntries(pins.map((p) => [p, end]))

describe("74LS pins on the bench", () => {
  it("lets an open input float near 1.2 V and reads it high", () => {
    const b = bench("74ls00", { "1A": { ohms: 1e9, to: "gnd" }, "1Y": { ohms: 4700, to: "vcc" } })
    expect(b.v("1A")).toBeGreaterThan(1.15)
    expect(b.v("1A")).toBeLessThan(1.35)
    expect(b.v("1Y"), "NAND of two highs").toBeLessThan(0.2)
  })

  it("switches at about 1.1 V: 1.2 V reads high, 0.9 V low", () => {
    expect(bench("74ls04", { "1A": { volts: 1.2 }, "1Y": { ohms: 4700, to: "vcc" } }).v("1Y")).toBeLessThan(0.2)
    expect(bench("74ls04", { "1A": { volts: 0.9 }, "1Y": { ohms: 10e3, to: "gnd" } }).v("1Y")).toBeGreaterThan(3)
  })

  it("pulls an input low only through a small resistor, sourcing no more than IIL", () => {
    expect(bench("74ls04", { "1A": { ohms: 1000, to: "gnd" }, "1Y": { ohms: 10e3, to: "gnd" } }).v("1Y"), "1 kΩ: low").toBeGreaterThan(3)
    expect(bench("74ls04", { "1A": { ohms: 100e3, to: "gnd" }, "1Y": { ohms: 4700, to: "vcc" } }).v("1Y"), "100 kΩ: still high").toBeLessThan(0.2)
    // IIL maximum per input (each sheet's electrical characteristics).
    const iil: [string, string, number][] = [
      ["74ls00", "1A", 0.4e-3],
      ["74ls04", "1A", 0.4e-3],
      ["74ls08", "1A", 0.4e-3],
      ["74ls32", "1A", 0.4e-3],
      ["74ls86", "1A", 0.8e-3],
      ["74ls74", "1D", 0.4e-3],
      ["74ls74", "1CLK", 0.4e-3],
      ["74ls74", "1PRE", 0.8e-3],
      ["74ls76", "1J", 0.4e-3],
      ["74ls76", "1CLK", 0.8e-3],
      ["74ls90", "CKA", 2.4e-3],
      ["74ls90", "CKB", 3.2e-3],
      ["74ls90", "R01", 0.4e-3],
      ["74ls93", "CKB", 1.6e-3],
      ["74ls47", "A", 0.4e-3],
      ["74ls47", "BIRBO", 1.2e-3],
    ]
    for (const [def, pin, max] of iil) {
      const amps = -bench(def, { [pin]: "gnd" }).i(pin)
      expect.soft(amps, `${def} ${pin}`).toBeGreaterThan(max / 4)
      expect.soft(amps, `${def} ${pin}`).toBeLessThanOrEqual(max)
    }
  })

  it("drives about 3.4 V at 0.4 mA and 0.35 V sinking 8 mA", () => {
    const hi = bench("74ls00", { ...all(QUAD_IN, "gnd"), "1Y": { ohms: 8500, to: "gnd" } })
    expect(-hi.i("1Y")).toBeCloseTo(0.4e-3, 4)
    expect(hi.v("1Y")).toBeGreaterThan(3.3)
    expect(hi.v("1Y")).toBeLessThan(3.6)
    const lo = bench("74ls00", { "1Y": { ohms: 580, to: "vcc" } })
    expect(lo.i("1Y")).toBeCloseTo(8e-3, 3)
    expect(lo.v("1Y")).toBeGreaterThan(0.3)
    expect(lo.v("1Y")).toBeLessThan(0.4)
  })

  it("sources about 33 mA into a short, from 3.5 V behind 100 Ω (SDYA009C Table 2), and survives it", () => {
    const b = bench("74ls04", { ...all(["1A"], "gnd"), "1Y": "gnd" })
    expect(-b.i("1Y")).toBeGreaterThan(30e-3)
    expect(-b.i("1Y")).toBeLessThan(36e-3)
    expect(b.run(1500).damage[b.u.id]).toBeUndefined()
  })

  it("burns an output that sinks more than 100 mA for a second, driven low into the supply", () => {
    const b = bench("74ls04", { "1Y": "vcc" })
    expect(b.i("1Y")).toBeGreaterThan(0.1)
    const s = b.run(2500)
    expect(s.damage[b.u.id]).toBeDefined()
  })

  it("warns when an output sources past 0.4 mA or sinks past 8 mA, and not within them", () => {
    const sourcing = bench("74ls04", { "1A": "gnd", "1Y": { ohms: 1000, to: "gnd" } })
    expect(sourcing.chip().warnings.join(" ")).toMatch(/1Y sources about 3(\.\d+)? mA, over the 400 .A a TTL output is rated to source/)
    const sinking = bench("74ls04", { "1A": "vcc", "1Y": { ohms: 220, to: "vcc" } })
    expect(sinking.chip().warnings.join(" ")).toMatch(/1Y sinks about 1\d(\.\d+)? mA, over its 8 mA rating/)
    expect(bench("74ls04", { "1A": "vcc", "1Y": { ohms: 680, to: "vcc" } }).chip().warnings, "7 mA into a low output").toEqual([])
    expect(bench("74ls04", { "1A": "gnd", "1Y": { ohms: 10e3, to: "gnd" } }).chip().warnings, "0.35 mA out of a high one").toEqual([])
  })

  it("draws its typical supply current under the sheet's conditions", () => {
    // [part, inputs tied as the sheet's ICC note says, typical ICC]
    const cases: [string, Record<string, End>, number][] = [
      ["74ls00", all(QUAD_IN, "vcc"), 2.4e-3],
      ["74ls04", all(["1A", "2A", "3A", "4A", "5A", "6A"], "vcc"), 3.6e-3],
      ["74ls08", all(QUAD_IN, "vcc"), 2.4e-3],
      ["74ls08", all(QUAD_IN, "gnd"), 4.4e-3],
      ["74ls32", { ...all(["1A", "2A", "3A", "4A"], "vcc"), ...all(["1B", "2B", "3B", "4B"], "gnd") }, 3.1e-3],
      ["74ls32", all(QUAD_IN, "gnd"), 4.9e-3],
      ["74ls86", all(QUAD_IN, "gnd"), 6.1e-3],
      ["74ls74", all(["1CLK", "2CLK"], "gnd"), 4e-3],
      ["74ls76", all(["1CLK", "2CLK"], "gnd"), 4e-3],
      ["74ls90", all(["CKA", "CKB", "R01", "R02", "R91", "R92"], "gnd"), 9e-3],
      ["74ls93", all(["CKA", "CKB", "R01", "R02"], "gnd"), 9e-3],
      ["74ls47", all(["A", "B", "C", "D", "LT", "RBI", "BIRBO"], "vcc"), 7e-3],
    ]
    for (const [def, ends, typ] of cases) expect.soft(bench(def, ends).i("VCC") / typ, `${def} ${JSON.stringify(Object.values(ends)[0])}`).toBeCloseTo(1, 1)
    // Where the pin models alone draw more than the typical ICCH, it stays under the maximum.
    expect(bench("74ls00", all(QUAD_IN, "gnd")).i("VCC")).toBeLessThan(1.6e-3)
    expect(bench("74ls04", all(["1A", "2A", "3A", "4A", "5A", "6A"], "gnd")).i("VCC")).toBeLessThan(2.4e-3)
  })

  it("works from about 3.5 V and warns below 4.75 V", () => {
    const b = bench("74ls00", { "1Y": { ohms: 4700, to: "vcc" } }, 3.7)
    expect(b.chip().powered).toBe(true)
    expect(b.v("1Y")).toBeLessThan(0.2)
    expect(b.chip().warnings.join(" ")).toMatch(/below the 4\.75 V minimum/)
    expect(bench("74ls00", {}, 3.2).chip().powered).toBe(false)
  })

  it("dies above 7 V on VCC, an input above 7 V, and a counter's clock above 5.5 V", () => {
    const supply = bench("74ls00", {}, 7.5)
    expect(supply.s.damage[supply.u.id]?.fail).toBe("short")
    expect(bench("74ls00", { "1A": { volts: 6.5 } }).s.damage).toEqual({})
    expect(bench("74ls00", { "1A": { volts: 7.5 } }).s.damage[bench("74ls00", {}).u.id]).toBeUndefined()
    const input = bench("74ls00", { "1A": { volts: 7.5 } })
    expect(input.s.damage[input.u.id]).toBeDefined()
    const clock = bench("74ls90", { CKA: { volts: 6 } })
    expect(clock.s.damage[clock.u.id]).toBeDefined()
    expect(bench("74ls90", { R01: { volts: 6 } }).s.damage).toEqual({})
  })

  it("sinks a segment at about 0.35 V and 24 mA, and warns past that", () => {
    const zero = all(["A", "B", "C", "D"], "gnd")
    const rated = bench("74ls47", { ...zero, a: { ohms: 193, to: "vcc" } })
    expect(rated.i("a")).toBeCloseTo(24e-3, 3)
    expect(rated.v("a")).toBeGreaterThan(0.3)
    expect(rated.v("a")).toBeLessThan(0.4)
    expect(bench("74ls47", { ...zero, a: { ohms: 330, to: "vcc" } }).chip().warnings).toEqual([])
    const over = bench("74ls47", { ...zero, a: { ohms: 100, to: "vcc" } })
    expect(over.chip().warnings.join(" ")).toMatch(/segment a sinks about 4\d(\.\d+)? mA, over its 24 mA rating/)
  })
})

describe("the 74LS47's ripple blanking on the bench", () => {
  it("blanks a 0 with RBI low and pulls RBO low, then lets RBO go and shows a 1", () => {
    const b = builder(GRID)
    const u = b.place("74ls47", 20, 10)
    const at = Object.fromEntries(getDef("74ls47")!.pins.map((p) => [p.id, { x: 20 + p.x, y: 10 + p.y }]))
    const ground = (x: number, y: number) => b.place("ground", x - 1, y)
    const rail = (x: number, y: number) => b.place("supply", x - 1, y - 2, { value: "+5V", voltage: "5 V" })
    b.wire(u, "VCC", rail(at.VCC.x, at.VCC.y - 2), "V")
    ground(at.GND.x, at.GND.y)
    for (const pin of ["B", "C", "D", "RBI"]) b.wire(u, pin, ground(at[pin].x - 3, at[pin].y), "GND")
    const a = b.place("logic-state", at.A.x - 7, at.A.y - 1, { vdd: "5 V" })
    b.wire(a, "OUT", u, "A")
    const r = b.place("resistor", at.b.x + 3, at.b.y - 1, { value: "470 Ω" })
    b.wire(u, "b", r, "1")
    b.wire(r, "2", rail(at.b.x + 7, at.b.y), "V")
    const loop = new SimLoop()
    loop.setDoc(b.doc)
    const set = (on: boolean) => loop.setParts({ ...b.doc.parts, [partKey(a.id, "S")]: { on } })
    set(false)
    loop.setLogic(true)
    loop.setRunning(true)
    const run = runner(loop)
    let s = run(100 * US)
    const chip = () => s.digital[u.id] as TtlSnapshot
    expect(chip().state.find((x) => x.label === "Shows")?.value).toBe("blank (zero blanked, RBO low)")
    expect(s.pinVoltage[pinKey(u.id, "BIRBO")], "RBO low").toBeLessThan(0.5)
    expect(Math.abs(s.pinCurrent[pinKey(u.id, "b")]), "segment b off").toBeLessThan(1e-4)
    set(true)
    s = run(300 * US)
    expect(chip().state.find((x) => x.label === "Shows")?.value).toBe("1")
    expect(s.pinVoltage[pinKey(u.id, "BIRBO")], "RBO let go, pulled up inside").toBeGreaterThan(3.5)
    expect(s.pinCurrent[pinKey(u.id, "b")], "segment b sinking").toBeGreaterThan(5e-3)
  })
})

describe("a 74LS90 counting into a 74LS47 and a common-anode display", () => {
  function counter(edges: number) {
    const b = builder(GRID)
    const src = b.place("dc-source", 0, 0, { value: "5 V", rint: "0.01 Ω", imax: "3 A" })
    const gnd = b.place("ground", 4, 60)
    b.wire(src, "-", gnd, "GND")
    const clock = b.place("pulse-source", 0, 20, { high: "5 V", low: "0 V", freq: "10 kHz", duty: "50", delay: "100 us", rint: "25 Ω" })
    const reset = b.place("pulse-source", 0, 40, { high: "5 V", low: "0 V", freq: "1 Hz", width: "50 us", rint: "25 Ω" })
    const cnt = b.place("74ls90", 20, 0)
    const dec = b.place("74ls47", 40, 0)
    const ds = b.place("seven-segment-ca", 80, 0)
    const power = (u: PlacedObject) => {
      b.wire(src, "+", u, "VCC")
      b.wire(u, "GND", gnd, "GND")
    }
    power(cnt)
    power(dec)
    b.wire(clock, "+", cnt, "CKA")
    b.wire(clock, "-", gnd, "GND")
    b.wire(reset, "+", cnt, "R01")
    b.wire(reset, "+", cnt, "R02")
    b.wire(reset, "-", gnd, "GND")
    b.wire(cnt, "R91", gnd, "GND")
    b.wire(cnt, "R92", gnd, "GND")
    b.wire(cnt, "QA", cnt, "CKB")
    for (const [q, d] of [["QA", "A"], ["QB", "B"], ["QC", "C"], ["QD", "D"]]) b.wire(cnt, q, dec, d)
    b.wire(src, "+", dec, "LT")
    b.wire(src, "+", dec, "RBI")
    for (const [k, s] of SEGMENTS.entries()) {
      const r = b.place("resistor", 60, 2 + 4 * k, { value: "330 Ω" })
      b.wire(dec, s, r, "1")
      b.wire(r, "2", ds, s)
    }
    b.wire(src, "+", ds, "COM3")
    const loop = new SimLoop()
    loop.setDoc(b.doc)
    loop.setParts(b.doc.parts)
    loop.setLogic(true)
    loop.setRunning(true)
    // The clock's falling edges come at 150 µs, 250 µs…: stop 30 µs past the last one to count.
    const s = runTo(loop, (50 + 100 * edges + 30) * US)
    // A segment is lit when its LED carries current (the display's own brightness is the eye's slow average).
    const lit = SEGMENTS.filter((seg) => Math.abs(s.pinCurrent[pinKey(ds.id, seg)] ?? 0) > 5e-3).join("")
    return { s, lit, count: (s.digital[cnt.id] as TtlSnapshot).state[0]?.value, damage: s.damage }
  }

  it("shows the count: seven edges after the reset it reads 7, twelve edges 2", () => {
    const seven = counter(7)
    expect(seven.count).toMatch(/= 7$/)
    expect(seven.lit).toBe("abc")
    expect(seven.damage).toEqual({})
    const twelve = counter(12)
    expect(twelve.count).toMatch(/= 2$/)
    expect(twelve.lit).toBe("abdeg")
  })
})

describe("a race between two paths, chip to chip", () => {
  /**
   * A rising A reaches one input of a gate at once and the other through inverters. NAND(A, A
   * through three inverters) drops for the chain's 28 ns: a hazard the gate passes. OR(A, A
   * through one inverter) would drop for the inverter's 9 ns, shorter than the OR's 14 ns: the
   * gate never moves.
   */
  function race() {
    const b = builder(GRID)
    const src = b.place("dc-source", 0, 0, { value: "5 V", rint: "0.01 Ω", imax: "3 A" })
    const gnd = b.place("ground", 4, 60)
    const inv = b.place("74ls04", 20, 0)
    const nand = b.place("74ls00", 40, 0)
    const or = b.place("74ls32", 60, 0)
    const a = b.place("pulse-source", 0, 20, { high: "5 V", low: "0 V", freq: "10 kHz", duty: "50", rint: "25 Ω" })
    b.wire(src, "-", gnd, "GND")
    for (const u of [inv, nand, or]) {
      b.wire(src, "+", u, "VCC")
      b.wire(u, "GND", gnd, "GND")
    }
    b.wire(a, "-", gnd, "GND")
    b.wire(a, "+", inv, "1A")
    b.wire(inv, "1Y", inv, "2A")
    b.wire(inv, "2Y", inv, "3A")
    b.wire(a, "+", nand, "1A")
    b.wire(inv, "3Y", nand, "1B")
    b.wire(a, "+", or, "1A")
    b.wire(inv, "1Y", or, "1B")
    for (const [u, pin] of [[nand, "1Y"], [or, "1Y"]] as const) {
      const r = b.place("resistor", 80, u === nand ? 0 : 6, { value: "10 kΩ" })
      b.wire(u, pin, r, "1")
      b.wire(r, "2", gnd, "GND")
    }
    const loop = new SimLoop()
    loop.setDoc(b.doc)
    loop.setParts(b.doc.parts)
    loop.setProbes([
      { id: "nand", a: pinKey(nand.id, "1Y"), b: null },
      { id: "or", a: pinKey(or.id, "1Y"), b: null },
    ])
    loop.setLogic(true)
    loop.setRunning(true)
    const store = new LogicStore()
    let clock = 0
    loop.advance(0)
    while (clock < 0.35) {
      loop.advance((clock += 0.01))
      const s = loop.snapshot()!
      if (s.logic) store.push(s.logic, s.traceProbes)
    }
    /** Low pulses, once the chips have settled after power-up: from each fall to the rise after it. */
    const lows = (id: string) => {
      const e = store.edges(id)
      const out: number[] = []
      if (e) for (let i = 1; i + 1 < e.count; i++) if (e.times[i] > 50 * US && e.levels[i - 1] && !e.levels[i]) out.push(e.times[i + 1] - e.times[i])
      return out
    }
    return { nand: lows("nand"), or: lows("or") }
  }

  it("passes the NAND's 28 ns hazard and swallows the OR's 9 ns one", () => {
    const r = race()
    expect(r.nand.length, "one hazard per rising edge of A").toBeGreaterThanOrEqual(3)
    for (const w of r.nand) expect(w / NS).toBeCloseTo(28, 6)
    expect(r.or, "the OR's output never drops").toEqual([])
  })
})

describe("an SR latch of two 74LS00 gates", () => {
  // The latch lab: /S and /R from switches, each NAND's output into the other's second input.
  // With both inputs high it holds, and at power-up it must fall into one state, not toggle in step.
  it.each(["fixed", "adaptive"] as const)("powers up into one state, then sets, resets and holds, under %s timing", (mode) => {
    const b = builder(GRID)
    const u = b.place("74ls00", 30, 10, { ref: "U1" })
    b.place("supply", 34, 9, { value: "+5V", voltage: "5 V" })
    b.place("ground", 34, 27)
    const s = b.place("logic-state", 20, 11, { vdd: "5 V", ref: "S" })
    const r = b.place("logic-state", 20, 17, { vdd: "5 V", ref: "R" })
    b.wire(s, "OUT", u, "1A")
    b.wire(r, "OUT", u, "2B")
    b.wire(u, "1Y", u, "2A", [[41, 13], [41, 21], [27, 21], [27, 16]])
    b.wire(u, "2Y", u, "1B", [[44, 17], [44, 8], [29, 8], [29, 14]])
    const nets = pinPartition(b.doc).map((n) => n.filter((p) => /^(U1|S|R)\./.test(p)).sort().join(" ")).filter((n) => n.includes("U1.")).sort()
    expect(nets).toEqual(["R.OUT U1.2B", "S.OUT U1.1A", "U1.1B U1.2Y", "U1.1Y U1.2A", "U1.GND", "U1.VCC"])

    const loop = new SimLoop()
    loop.setTiming({ mode, precision: 1 })
    loop.setDoc(b.doc)
    const inputs = (sLow: boolean, rLow: boolean) => loop.setParts({ ...b.doc.parts, [partKey(s.id, "S")]: { on: !sLow }, [partKey(r.id, "S")]: { on: !rLow } })
    inputs(false, false)
    loop.setProbes([
      { id: "Q", a: pinKey(u.id, "1Y"), b: null },
      { id: "QN", a: pinKey(u.id, "2Y"), b: null },
    ])
    loop.setLogic(true)
    loop.setRunning(true)
    const store = new LogicStore()
    let clock = 0
    let from = 0
    loop.advance(0)
    /** Runs to `until`: Q and /Q as levels (null between them), and each one's edges since the last run. */
    const run = (until: number) => {
      let snap = loop.snapshot()!
      while (snap.time < until) {
        loop.advance((clock += 0.02))
        snap = loop.snapshot()!
        if (snap.logic) store.push(snap.logic, snap.traceProbes)
      }
      const level = (pin: string) => {
        const v = snap.pinVoltage[pinKey(u.id, pin)]
        return v > 3 ? true : v < 0.4 ? false : null
      }
      const edges = (id: string) => {
        const e = store.edges(id)
        let n = 0
        if (e) for (let i = 0; i < e.count; i++) if (e.times[i] > from && e.times[i] <= snap.time) n++
        return n
      }
      const out = { q: level("1Y"), qn: level("2Y"), edges: edges("Q") + edges("QN"), warnings: (snap.digital[u.id] as TtlSnapshot).warnings }
      from = snap.time
      return out
    }

    const up = run(200 * US)
    expect(up.q, "Q settles high or low").not.toBeNull()
    expect(up.qn, "/Q is Q's complement").toBe(!up.q)
    expect(up.edges, "a few edges as it powers up, not a 50 MHz ring").toBeLessThanOrEqual(6)
    expect(run(400 * US)).toEqual({ q: up.q, qn: up.qn, edges: 0, warnings: [] })
    inputs(true, false)
    expect(run(500 * US)).toMatchObject({ q: true, qn: false })
    inputs(false, false)
    expect(run(700 * US), "holds set").toEqual({ q: true, qn: false, edges: 0, warnings: [] })
    inputs(false, true)
    expect(run(800 * US)).toMatchObject({ q: false, qn: true, edges: 2 })
    inputs(false, false)
    expect(run(1000 * US), "holds reset").toEqual({ q: false, qn: true, edges: 0, warnings: [] })
  })
})

describe("the TTL decade counter example", () => {
  it("shows its count on the display, and RESET clears it", () => {
    const doc = ttlCounter.build(GRID)
    const find = (def: string) => doc.objects.find((o) => o.def === def)!
    const clock = find("pulse-source")
    // Its 2 Hz, sped up to 10 kHz so a millisecond shows ten counts.
    clock.props = { ...clock.props, freq: "10 kHz" }
    const reset = find("logic-state")
    const counter = find("74ls90")
    const display = find("seven-segment-ca")
    const loop = new SimLoop()
    loop.setDoc(doc)
    const flip = (on: boolean) => loop.setParts({ ...doc.parts, [partKey(reset.id, "S")]: { on } })
    flip(true)
    loop.setLogic(true)
    loop.setRunning(true)
    const run = runner(loop)
    const count = (s: ReturnType<typeof run>) => (s.digital[counter.id] as TtlSnapshot).state[0].value
    const lit = (s: ReturnType<typeof run>) => SEGMENTS.filter((seg) => Math.abs(s.pinCurrent[pinKey(display.id, seg)] ?? 0) > 3e-3).join("")
    // The clock falls at 50 µs, 150 µs, 250 µs…: RESET holds the first, then lets go well before the next.
    let s = run(100 * US)
    expect(count(s)).toMatch(/^0000 = 0 \(held at 0/)
    expect(lit(s)).toBe("abcdef")
    flip(false)
    s = run(380 * US)
    expect(count(s)).toBe("0011 = 3")
    expect(lit(s)).toBe("abcdg")
    expect(s.damage).toEqual({})
    expect((s.digital[counter.id] as TtlSnapshot).warnings).toEqual([])
  })
})

describe("the TTL full adder example", () => {
  it.each(["fixed", "adaptive"] as const)("shows A + B + CIN on its S and COUT LEDs for every input, under %s timing", (mode) => {
    const doc = ttlFullAdder.build(GRID)
    const byRef = (ref: string) => doc.objects.find((o) => o.props?.ref === ref)!
    const [a, b, cin, sum, carry] = ["A", "B", "CIN", "S", "COUT"].map(byRef)
    const chips = doc.objects.filter((o) => o.def.startsWith("74ls"))
    expect(chips.map((o) => o.def).sort()).toEqual(["74ls04", "74ls08", "74ls32", "74ls86"])
    const loop = new SimLoop()
    loop.setTiming({ mode, precision: 1 })
    loop.setDoc(doc)
    const set = (bits: number) =>
      loop.setParts({ ...doc.parts, [partKey(a.id, "S")]: { on: (bits & 4) > 0 }, [partKey(b.id, "S")]: { on: (bits & 2) > 0 }, [partKey(cin.id, "S")]: { on: (bits & 1) > 0 } })
    set(0)
    loop.setLogic(true)
    loop.setRunning(true)
    const run = runner(loop)
    let t = 0
    for (let bits = 0; bits < 8; bits++) {
      set(bits)
      const s = run((t += 200 * US))
      const total = (bits >> 2) + ((bits >> 1) & 1) + (bits & 1)
      // Each LED sinks into its 74LS04 output: about 6 mA when lit, inside the output's 8 mA.
      for (const [led, on] of [[sum, total % 2 === 1], [carry, total >= 2]] as const) {
        const amps = Math.abs(s.pinCurrent[pinKey(led.id, "1")] ?? 0)
        if (on) expect(amps, `${led.props!.ref} at ${bits.toString(2).padStart(3, "0")}`).toBeGreaterThan(4e-3)
        if (on) expect(amps).toBeLessThan(8e-3)
        else expect(amps, `${led.props!.ref} at ${bits.toString(2).padStart(3, "0")}`).toBeLessThan(1e-4)
      }
      expect(s.damage).toEqual({})
      for (const chip of chips) expect((s.digital[chip.id] as TtlSnapshot).warnings, chip.def).toEqual([])
    }
  })
})

/**
 * A chip with pulse sources on some inputs, each from below on its pin's own row, and a 10 kΩ load
 * on each output watched; the rest open. Its nets are checked first: no wire runs through a pin.
 */
function timingRig(def: string, timing: TimingSettings, drive: Record<string, Record<string, string>>, watch: string[]) {
  const b = builder(GRID)
  const X = 40
  const Y = 10
  const u = b.place(def, X, Y)
  const pins = getDef(def)!.pins
  const at = Object.fromEntries(pins.map((p) => [p.id, { x: X + p.x, y: Y + p.y }]))
  const below = Math.max(...pins.map((p) => p.y)) + Y + 4
  b.place("supply", at.VCC.x - 1, at.VCC.y - 2, { value: "+5V", voltage: "5 V" })
  b.place("ground", at.GND.x - 1, at.GND.y)
  for (const [k, [pin, props]] of Object.entries(drive).entries()) {
    const x = X - 12 - 4 * k
    const src = b.place("pulse-source", x, below, { high: "5 V", low: "0 V", rint: "25 Ω", ...props })
    b.wire(src, "+", u, pin, [[x + 1, at[pin].y]])
    b.place("ground", x, below + 4)
  }
  for (const pin of watch) {
    const r = b.place("resistor", at[pin].x + 3, at[pin].y - 1, { value: "10 kΩ" })
    b.wire(u, pin, r, "1")
    b.wire(r, "2", b.place("ground", at[pin].x + 8, at[pin].y), "GND")
  }
  for (const net of pinPartition(b.doc)) expect(net.filter((n) => n.startsWith("U1.")).length, net.join(" ")).toBeLessThanOrEqual(1)
  const loop = new SimLoop()
  loop.setTiming(timing)
  loop.setDoc(b.doc)
  loop.setParts(b.doc.parts)
  loop.setProbes(watch.map((pin) => ({ id: pin, a: pinKey(u.id, pin), b: null })))
  loop.setLogic(true)
  loop.setRunning(true)
  const store = new LogicStore()
  let clock = 0
  loop.advance(0)
  const run = (seconds: number) => {
    let s = loop.snapshot()!
    while (s.time < seconds) {
      loop.advance((clock += 0.02))
      s = loop.snapshot()!
      if (s.logic) store.push(s.logic, s.traceProbes)
    }
    return s
  }
  /** The edges `pin` made after `from`: [level, time] in the order they came. */
  const edges = (pin: string, from: number) => {
    const e = store.edges(pin)
    const out: [boolean, number][] = []
    if (e) for (let i = 0; i < e.count; i++) if (e.times[i] > from) out.push([e.levels[i] > 0, e.times[i]])
    return out
  }
  return { u, run, edges }
}

describe("74LS parts under adaptive timing: a pulse source's edges at their own time", () => {
  const ADAPTIVE: TimingSettings = { mode: "adaptive", precision: 1 }
  const near = (t: number, want: number) => Math.abs(t - want) < 0.1 * NS

  it("swallows a 5 ns pulse into a 74LS04 (shorter than its 10 ns delay) and passes a 50 ns one, edges in order", () => {
    const short = timingRig("74ls04", ADAPTIVE, { "1A": { freq: "100 kHz", width: "5 ns" } }, ["1Y"])
    short.run(45 * US)
    expect(short.edges("1Y", 5 * US)).toEqual([])
    const long = timingRig("74ls04", ADAPTIVE, { "1A": { freq: "100 kHz", width: "50 ns" } }, ["1Y"])
    long.run(45 * US)
    // The first four pulses after power-up (a tick may run past the 45 µs asked).
    const e = long.edges("1Y", 5 * US).slice(0, 8)
    expect(e.map(([level]) => level)).toEqual([false, true, false, true, false, true, false, true])
    // Each pulse comes out 10 ns after it starts (tPHL) and ends 9 ns after it does (tPLH).
    for (let k = 0; k < 4; k++) {
      expect(near(e[2 * k][1], (10 + 10 * k) * US + 10 * NS), `fall ${k}: ${e[2 * k][1]}`).toBe(true)
      expect(near(e[2 * k + 1][1], (10 + 10 * k) * US + 59 * NS), `rise ${k}: ${e[2 * k + 1][1]}`).toBe(true)
    }
  })

  it("clocks a 74LS74 on D set 4 µs before the edge (inside one 20 µs step), with no set-up warning", () => {
    // D: high 101–201 µs, low to 301, high to 401. CLK rises at 105, 205, 305 and 405 µs.
    const rig = timingRig(
      "74ls74",
      ADAPTIVE,
      { "1D": { freq: "5 kHz", duty: "50", delay: "101 us" }, "1CLK": { freq: "10 kHz", duty: "50", delay: "105 us" } },
      ["1Q"],
    )
    // 1Q after each edge (1PRE and 1CLR open, so high).
    const q: string[] = []
    for (const t of [110, 210, 310, 410]) {
      const chip = rig.run(t * US).digital[rig.u.id] as TtlSnapshot
      q.push(chip.state[0].value)
      expect(chip.warnings.filter((w) => /needs|changed on/.test(w))).toEqual([])
    }
    expect(q).toEqual(["1", "0", "1", "0"])
    const e = rig.edges("1Q", 150 * US)
    expect(e.map(([level]) => level)).toEqual([false, true, false])
    expect(near(e[0][1], 205 * US + FLIP_FLOP_TIMING["74LS74"].fall)).toBe(true)
    expect(near(e[1][1], 305 * US + FLIP_FLOP_TIMING["74LS74"].rise)).toBe(true)
    expect(near(e[2][1], 405 * US + FLIP_FLOP_TIMING["74LS74"].fall)).toBe(true)
  })
})
