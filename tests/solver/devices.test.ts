/**
 * The graph's semiconductors as equations (`src/sim/devices.ts`): what they conduct and what they
 * hold, at 27 °C and at 100 °C, against LTspice's numbers for the same `.model` card, and their
 * slopes against the difference between two neighbouring points, which Newton's method lives on.
 */
import { describe, expect, it } from "vitest"
import { baseOhms, bjtAt, bjtLaw, BJT, channelLaw, diodeAt, diodeLaw, DIODE, gateDrainLaw, limitCollector, limitDiode, mosAt, outerCollectorLaw, thermalVolts, type BjtModel, type DiodeModel, type MosModel } from "@/sim/devices"
import { readCard } from "@/sim/model-card"

/**
 * LTspice 26 with `gmin` at 1e-18, `reltol` at 1e-7 and 15 digits: currents from `.op`, a
 * conductance and a capacitance from `.ac` at 1 kHz. It agrees with the formulas in the literature
 * to 3e-5; what it leaves is the tolerance of its own solution.
 */
const WITHIN = 1e-4
/** What `gmin` adds across a junction at some volts, A: the most there is of some leakages. */
const GMIN_AMPS = 2e-17

/** By what share of the greater of them two numbers differ, once `slack` is taken off. */
const apart = (a: number, b: number, slack = 0) => Math.max(0, Math.abs(a - b) - slack) / Math.max(Math.abs(a), Math.abs(b), 1e-300)

function model<K extends "diode" | "bjt" | "mos">(card: string, kind: "D" | "NPN" | "NMOS" | "PMOS", key: K): K extends "diode" ? DiodeModel : K extends "bjt" ? BjtModel : MosModel {
  const read = readCard(card, kind)
  if (!read || typeof read === "string") throw new Error(read ?? "no card")
  expect(read.unused, "every parameter of the card counts").toEqual([])
  return (read as Record<string, unknown>)[key] as never
}

describe("a diode", () => {
  const card = ".model DX D(Is=5n N=1.9 Ikf=40m Isr=2n Nr=2 BV=20 Ibv=1m Nbv=1.5 TT=12n Cjo=80p Vj=0.7 M=0.42 Fc=0.5 TBV1=1m)"
  /** Volts; amps, siemens and farads: breakdown, reverse, recombination, forward, high injection. */
  const table: Record<number, number[][]> = {
    27: [
      [-20.05, -0.0036282442, 0.093517302, 1.1414777e-9],
      [-19, -1.3123918e-8, 1.7336399e-10, 1.9694973e-11],
      [-5, -9.8257313e-9, 3.5555339e-10, 3.3156126e-11],
      [-0.4, -7.4166051e-9, 9.7158345e-10, 6.6167742e-11],
      [0.2, 3.6906792e-7, 7.4949079e-6, 9.2233239e-11],
      [0.45, 5.5208928e-5, 0.001102317, 1.3310611e-10],
      [0.7, 0.0075250268, 0.14110584, 1.8452586e-9],
      [0.9, 0.17149736, 2.3309421, 2.8148982e-8],
    ],
    100: [
      [-20.05, -1.4257178e-6, 1.7131584e-8, 1.9279345e-11],
      [-19, -1.4074564e-6, 1.7659181e-8, 1.9707503e-11],
      [-5, -1.069913e-6, 3.663564e-8, 3.3430854e-11],
      [-0.4, -8.1550426e-7, 1.221927e-7, 6.9985262e-11],
      [0.2, 1.8149438e-5, 3.0247162e-4, 1.0952372e-10],
      [0.45, 0.0010172929, 0.016050102, 3.4053739e-10],
      [0.7, 0.041499314, 0.51970798, 6.428747e-9],
      [0.9, 0.4190413, 5.0288017, 6.0573324e-8],
    ],
  }

  it.each([27, 100])("conducts and holds what LTspice's does at %i °C", (celsius) => {
    const d = diodeAt(model(card, "D", "diode"), celsius)
    const out = new Float64Array(4)
    for (const [v, i, g, c] of table[celsius]) {
      diodeLaw(d, v, out)
      expect.soft(apart(out[0], i), `current at ${v} V`).toBeLessThan(WITHIN)
      expect.soft(apart(out[1], g), `conductance at ${v} V`).toBeLessThan(WITHIN)
      expect.soft(apart(out[3], c), `capacitance at ${v} V`).toBeLessThan(WITHIN)
    }
  })

  it("holds a charge whose slope is its capacitance, on both sides of FC·VJ and into breakdown", () => {
    const d = diodeAt(model(card, "D", "diode"), 60)
    const [a, b, at] = [new Float64Array(4), new Float64Array(4), new Float64Array(4)]
    const h = 1e-6
    for (const v of [-20.6, -3, 0, d.fc * d.vj - 1e-3, d.fc * d.vj + 1e-3, 0.8]) {
      diodeLaw(d, v - h, a)
      diodeLaw(d, v + h, b)
      diodeLaw(d, v, at)
      expect.soft(apart((b[0] - a[0]) / (2 * h), at[1]), `conductance at ${v} V`).toBeLessThan(1e-5)
      expect.soft(apart((b[2] - a[2]) / (2 * h), at[3]), `capacitance at ${v} V`).toBeLessThan(1e-5)
    }
  })

  it("stays finite where Newton's guesses go: 1 kV forward, 1 kV past breakdown", () => {
    const d = diodeAt({ ...DIODE, bv: 20 }, 27)
    const out = new Float64Array(4)
    for (const v of [1000, -1020]) {
      diodeLaw(d, v, out)
      expect.soft(Number.isFinite(out[0]) && Number.isFinite(out[1]), `${v} V`).toBe(true)
      expect.soft(Math.sign(out[0])).toBe(Math.sign(v))
    }
  })

  it("is let no further forward in one iteration than its current can follow, and as far back as it likes", () => {
    const d = diodeAt({ ...DIODE, bv: 20 }, 27)
    expect(limitDiode(d, 5, 0.6)).toBeLessThan(0.8)
    expect(limitDiode(d, -5, 0.6)).toBe(-5)
    expect(limitDiode(d, -40, -19.9), "into breakdown, a little at a time").toBeGreaterThan(-21)
  })
})

describe("a bipolar transistor", () => {
  const card = `.model QX NPN(Is=1e-15 Bf=150 Nf=1.01 Vaf=60 Ikf=30m Ise=2e-14 Ne=1.6 Br=4 Nr=1.02 Var=12 Ikr=20m Isc=5e-14 Nc=1.7 Xtb=1.4
+ Cje=12p Vje=0.7 Mje=0.35 Cjc=5p Vjc=0.55 Mjc=0.4 Tf=500p Xtf=8 Vtf=2.5 Itf=20m Tr=30n Fc=0.55 BVcbo=40 nBVcbo=6 BVbe=6 Ibvbe=1u nBVbe=2)`
  /**
   * Volts base to emitter and collector to emitter; collector and base amps; the farads the base
   * shows at its own pin, the base for a change at the collector, and the collector at its own.
   */
  const table: Record<number, number[][]> = {
    27: [
      [0.65, 2, 6.181484e-5, 5.5901018e-7, 2.4764691e-11, -3.0446532e-12, 3.0451847e-12],
      [0.75, 2, 0.0025856344, 2.108973e-5, 8.3281431e-11, -3.1205468e-12, 3.1117599e-12],
      [0.75, 0.2, 0.0025033218, 2.138629e-5, 9.6989127e-11, -1.0946436e-11, 1.0921495e-11],
      [0.72, 0.05, 7.1387683e-4, 3.3887906e-5, 1.7071773e-10, -1.3252955e-10, 1.32613e-10],
      [0.3, 5, 1.0236717e-10, 2.8716384e-11, 1.6624284e-11, -2.0279225e-12, 2.0279225e-12],
      [-6.1, 3, 5.0266068e-14, -6.9110237e-6, 7.0045223e-12, -1.5896597e-12, 1.5896597e-12],
      [0.6, -0.1, -3.8289891e-4, 8.3894245e-5, 4.1038884e-10, -3.9056235e-10, 3.9056504e-10],
      [0.68, 30, 3.3960802e-4, -5.1056312e-5, 2.7528118e-11, -1.0099586e-12, 1.0116283e-12],
    ],
    100: [
      [0.65, 2, 0.003605756, 2.1867573e-5, 1.0170662e-10, -3.1364447e-12, 3.0901074e-12],
      [0.75, 2, 0.037718462, 4.5629164e-4, 2.6145646e-9, -2.1494943e-11, 3.1650163e-12],
      [0.75, 0.2, 0.036406537, 4.865312e-4, 4.0811999e-9, -1.8902317e-10, 1.6357112e-10],
      [0.72, 0.05, 0.013950308, 0.0013509389, 7.6116733e-9, -5.7250961e-9, 5.806375e-9],
      [0.3, 5, 9.2063697e-8, 1.8519731e-9, 1.9024064e-11, -2.0054588e-12, 2.0054595e-12],
      [-6.1, 3, 9.1245762e-12, -4.7348087e-6, 7.0094994e-12, -1.5620134e-12, 1.5620134e-12],
      [0.6, -0.1, -0.012027716, 0.0029197534, 1.449895e-8, -1.4465955e-8, 1.4468079e-8],
      [0.68, 30, 0.01400903, -0.0021187241, 1.7666159e-10, -9.2053501e-13, 9.8897812e-13],
    ],
  }

  it.each([27, 100])("conducts and holds what LTspice's does at %i °C", (celsius) => {
    const q = bjtAt(model(card, "NPN", "bjt"), celsius)
    const out = new Float64Array(12)
    for (const [vbe, vce, ic, ib, bb, bc, cc] of table[celsius]) {
      bjtLaw(q, vbe, vbe - vce, out)
      const at = `${vbe} V on the base, ${vce} V on the collector`
      expect.soft(apart(out[0], ic, GMIN_AMPS), `collector current, ${at}`).toBeLessThan(WITHIN)
      expect.soft(apart(out[1], ib, GMIN_AMPS), `base current, ${at}`).toBeLessThan(WITHIN)
      expect.soft(apart(out[7] + out[8] + out[10], bb), `base, ${at}`).toBeLessThan(WITHIN)
      expect.soft(apart(-out[8] - out[10], bc), `base for the collector, ${at}`).toBeLessThan(WITHIN)
      expect.soft(apart(out[10], cc), `collector, ${at}`).toBeLessThan(WITHIN)
    }
  })

  it("has slopes that are the slopes of its currents and charges", () => {
    const q = bjtAt(model(card, "NPN", "bjt"), 60)
    const law = (vbe: number, vbc: number) => {
      const out = new Float64Array(12)
      bjtLaw(q, vbe, vbc, out)
      return out
    }
    const h = 1e-6
    /** Which entry is the slope of which, with the base-emitter voltage and with the base-collector one; and what a difference of two currents may be out by for their last digit, S. */
    const slopes = [["collector current", 0, 2, 3, 1e-15], ["base current", 1, 4, 5, 1e-15], ["base-emitter charge", 6, 7, 8, 0]] as const
    for (const [vbe, vbc] of [[0.7, -3], [0.75, 0.5], [0.4, 0.65], [0.72, -36], [-6.2, -2]]) {
      const [at, e0, e1, c0, c1] = [law(vbe, vbc), law(vbe - h, vbc), law(vbe + h, vbc), law(vbe, vbc - h), law(vbe, vbc + h)]
      // Beside the greatest slope of the point the others may be nothing at all.
      for (const [name, value, byBe, byBc, rounding] of slopes) {
        const most = Math.max(Math.abs(at[byBe]), Math.abs(at[byBc])) + rounding
        expect.soft(Math.abs((e1[value] - e0[value]) / (2 * h) - at[byBe]) / most, `${name} with vbe at ${vbe}, ${vbc} V`).toBeLessThan(1e-5)
        expect.soft(Math.abs((c1[value] - c0[value]) / (2 * h) - at[byBc]) / most, `${name} with vbc at ${vbe}, ${vbc} V`).toBeLessThan(1e-5)
      }
      expect.soft(apart((c1[9] - c0[9]) / (2 * h), at[10]), `base-collector charge at ${vbe}, ${vbc} V`).toBeLessThan(1e-5)
    }
  })

  /** `.ac` at 1 kHz of a base at −1 V under a collector at 3 V, `XCJC` 0.4: both parts of the collector's charge together. */
  it("splits the collector's charge by XCJC and loses none", () => {
    const whole = bjtAt({ ...BJT, cjc: 5e-12, vjc: 0.55, mjc: 0.4 }, 27)
    const split = { ...whole, xcjc: 0.4 }
    const [a, b] = [new Float64Array(12), new Float64Array(12)]
    bjtLaw(whole, -1, -4, a)
    bjtLaw(split, -1, -4, b)
    const [charge, farads] = outerCollectorLaw(split, -4)
    expect(b[10]).toBeCloseTo(0.4 * a[10], 18)
    expect(b[10] + farads).toBeCloseTo(a[10], 18)
    expect(b[9] + charge).toBeCloseTo(a[9], 18)
  })

  it("has a base resistance between RB and RBM, by the base's charge or by IRB", () => {
    const q = bjtAt({ ...BJT, rb: 200, rbm: 20 }, 27)
    expect(baseOhms(q, 0, 1), "at rest").toBe(200)
    expect(baseOhms(q, 0, 4), "RBM + (RB − RBM) / qb").toBe(65)
    // Halfway at IRB is what the parameter means; Berkeley's formula for it is 1 % off its own definition.
    expect(baseOhms({ ...q, irb: 1e-4 }, 1e-4, 1)).toBeNear(110, 1.5)
    expect(baseOhms({ ...q, irb: 1e-4 }, 1e-12, 1)).toBeNear(200, 0.1)
    expect(baseOhms({ ...q, irb: 1e-4 }, 0.1, 1)).toBeLessThan(35)
  })

  it("is taken into its avalanche a little at a time, however far a guess goes past it", () => {
    const q = bjtAt({ ...BJT, bvcbo: 40 }, 27)
    let v = -10
    for (let k = 0; k < 3; k++) v = limitCollector(q, -1000, v)
    expect(v).toBeGreaterThan(-40)
    expect(v).toBeLessThan(-35)
  })
})

describe("a power MOSFET", () => {
  const card = ".model MX VDMOS(Vto=2 Kp=5 Lambda=0.02 mtriode=1.6 ksubthres=0.08 theta=0.05)"
  /** Volts gate to source and drain to source; an N-channel's amps and a P-channel's. */
  const table: Record<number, number[][]> = {
    27: [
      [1.7, 5, 9.5093042e-6, 9.5093042e-6],
      [2, 5, 0.0084325929, 0.0084325929],
      [2.4, 0.1, 0.25189792, 0.25189792],
      [2.4, 5, 0.43252066, 0.43252066],
      [4, 0.4, 4.9263709, 4.9263709],
      [4, 1.8, 9.4181818, 9.4181818],
      [6, 12, 41.333333, 41.333333],
      [6, 0.5, 12.12, 12.12],
    ],
    100: [
      [1.7, 5, 4.1266133e-5, 6.8735732e-5],
      [2, 5, 0.019780684, 0.026403524],
      [2.4, 0.1, 0.22221041, 0.23385135],
      [2.4, 5, 0.43423793, 0.47319689],
      [4, 0.4, 3.6963653, 3.7372454],
      [4, 1.8, 7.2761973, 7.4178488],
      [6, 12, 30.824752, 31.117413],
      [6, 0.5, 8.8940231, 8.9372433],
    ],
  }

  it.each([27, 100])("conducts what LTspice's does at %i °C, of either channel", (celsius) => {
    const n = mosAt(model(card, "NMOS", "mos"), celsius, false)
    const p = mosAt(model(card.replace("VDMOS(Vto=2", "VDMOS(pchan Vto=-2"), "PMOS", "mos"), celsius, true)
    const out = new Float64Array(3)
    for (const [vgs, vds, ofN, ofP] of table[celsius]) {
      channelLaw(n, vgs, vds, out)
      expect.soft(apart(out[0], ofN), `N-channel, ${vgs} V on the gate, ${vds} V on the drain`).toBeLessThan(WITHIN)
      channelLaw(p, vgs, vds, out)
      expect.soft(apart(out[0], ofP), `P-channel, ${vgs} V on the gate, ${vds} V on the drain`).toBeLessThan(WITHIN)
    }
  })

  it("has slopes that are the slopes of its current, in every region", () => {
    const m = mosAt(model(card, "NMOS", "mos"), 27, false)
    const law = (vgs: number, vds: number) => {
      const out = new Float64Array(3)
      return { region: channelLaw(m, vgs, vds, out), id: out[0], gm: out[1], gds: out[2] }
    }
    const h = 1e-6
    for (const [vgs, vds, region] of [[1.6, 3, 3], [2.5, 0.1, 1], [5, 0.7, 1], [5, 10, 3]] as const) {
      const at = law(vgs, vds)
      expect.soft(at.region).toBe(region)
      expect.soft(apart((law(vgs + h, vds).id - law(vgs - h, vds).id) / (2 * h), at.gm), `gate, ${vgs}, ${vds} V`).toBeLessThan(1e-5)
      expect.soft(apart((law(vgs, vds + h).id - law(vgs, vds - h).id) / (2 * h), at.gds), `drain, ${vgs}, ${vds} V`).toBeLessThan(1e-5)
    }
  })

  it("holds between gate and drain what LTspice's does", () => {
    const m = mosAt(model(".model MX VDMOS(Cgdmax=1.5n Cgdmin=0.1n A=0.5)", "NMOS", "mos"), 27, false)
    const [out, a, b] = [new Float64Array(2), new Float64Array(2), new Float64Array(2)]
    const h = 1e-6
    /** Volts gate to drain, and farads. */
    const measured = [[-25, 1.4347368e-10], [-5, 3.0721553e-10], [-1, 7.0292921e-10], [-0.2, 9.0114427e-10], [0, 9.5542166e-10], [0.2, 1.0096987e-9], [1, 1.2070807e-9], [6, 1.4973069e-9]]
    for (const [v, farads] of measured) {
      gateDrainLaw(m, v, out)
      gateDrainLaw(m, v - h, a)
      gateDrainLaw(m, v + h, b)
      expect.soft(apart(out[1], farads), `at ${v} V`).toBeLessThan(WITHIN)
      expect.soft(apart((b[0] - a[0]) / (2 * h), farads), `as the slope of the charge, at ${v} V`).toBeLessThan(WITHIN)
    }
  })
})

describe("the thermal voltage", () => {
  it("is 25.865 mV at SPICE's 27 °C", () => {
    // k·T/q with the exact constants of the SI: 1.380649e-23 J/K, 1.602176634e-19 C, 300.15 K.
    expect(thermalVolts(27)).toBeCloseTo((1.380649e-23 * 300.15) / 1.602176634e-19, 9)
  })
})
