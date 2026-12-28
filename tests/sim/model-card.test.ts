/**
 * SPICE's `.model` cards as they are pasted into a part (`src/sim/model-card.ts`): the numbers and
 * the lines as SPICE writes them, what a card leaves out, and what is said of one that cannot be used.
 * The cards here are made up.
 */
import { describe, expect, it } from "vitest"
import { BJT, DIODE } from "@/sim/devices"
import { readCard, spiceNumber, type CardKind } from "@/sim/model-card"

function read(text: string, wants: CardKind) {
  const card = readCard(text, wants)
  if (!card || typeof card === "string") throw new Error(card ?? "no card")
  return card
}

function diode(text: string) {
  const card = read(text, "D")
  if (card.kind !== "D") throw new Error(card.kind)
  return { ...card.diode, unused: card.unused }
}

function transistor(text: string, wants: "NPN" | "PNP" = "NPN") {
  const card = read(text, wants)
  if (!("bjt" in card)) throw new Error(card.kind)
  return { ...card.bjt, unused: card.unused }
}

function mosfet(text: string, wants: "NMOS" | "PMOS" = "NMOS") {
  const card = read(text, wants)
  if (!("mos" in card)) throw new Error(card.kind)
  return card
}

describe("a number as SPICE writes it", () => {
  it.each([
    ["10", 10],
    ["-2.5", -2.5],
    [".5", 0.5],
    ["1e-14", 1e-14],
    ["2.52E-9", 2.52e-9],
    ["4.7k", 4700],
    ["2MEG", 2e6],
    ["2Meg", 2e6],
    // Any case: a capital M is milli too.
    ["5M", 5e-3],
    ["5m", 5e-3],
    ["10p", 1e-11],
    // Letters after the suffix are a unit, and so are those that are no suffix.
    ["10pF", 1e-11],
    ["3V", 3],
    ["1mil", 25.4e-6],
    ["100f", 1e-13],
    ["7u", 7e-6],
    ["7µ", 7e-6],
  ])("%s is %d", (text, value) => {
    expect(spiceNumber(text)).toBe(value)
  })

  it.each(["", "abc", "1.2.3", "{x}", "--3"])("%j is none", (text) => {
    expect(spiceNumber(text)).toBeNaN()
  })
})

describe("a diode's card", () => {
  it("is read over several lines, with comments, commas and brackets, whatever the case", () => {
    const d = diode(`
      * a small-signal diode
      .MODEL MyDiode d ( IS=2.5n, RS = 0.6
      + N=1.75 CJO=4p ; at 0 V
      * a line in between
      + M=.4 TT=20n BV=100 IBV=100uA)
    `)
    expect(d).toMatchObject({ is: 2.5e-9, rs: 0.6, n: 1.75, cjo: 4e-12, m: 0.4, tt: 2e-8, bv: 100, ibv: 1e-4, unused: [] })
  })

  it("has SPICE's defaults for what it leaves out", () => {
    expect(diode(".model X D")).toMatchObject({ is: 1e-14, n: 1, rs: 0, bv: Infinity, cjo: 0, vj: 1, m: 0.5, fc: 0.5, eg: 1.11, xti: 3, tnom: 27 })
    expect(diode(".model X D(Is=1n)")).toMatchObject({ ...DIODE, is: 1e-9 })
  })

  it("goes by the names other simulators have for the same", () => {
    expect(diode(".model X D(CJ0=3p PB=0.6 MJ=0.45 VB=30 TREF=25)")).toMatchObject({ cjo: 3e-12, vj: 0.6, m: 0.45, bv: 30, tnom: 25 })
  })

  it("takes zero volts of breakdown and a zero knee for none", () => {
    expect(diode(".model X D(BV=0 IKF=0)")).toMatchObject({ bv: Infinity, ikf: Infinity })
  })

  it("tells what it has no use for, and says nothing of the maker's remarks", () => {
    expect(diode(".model X D(Is=1n TIKF=1m Vp=0.3 IBVL=0 Iave=200m Vpk=75 mfg=Someone type=silicon Kf=1e-15)").unused).toEqual(["TIKF", "VP"])
  })
})

describe("a transistor's card", () => {
  it("is read for the polarity it has", () => {
    const text = ".model QN NPN(Is=20f Bf=300 Vaf=80 Ikf=0.1 Cje=12p Tf=500p)\n.model QP PNP(Is=15f Bf=250 VA=60)"
    expect(transistor(text)).toMatchObject({ is: 2e-14, bf: 300, vaf: 80, ikf: 0.1, cje: 12e-12, unused: [] })
    // The one that fits the part, when there are several.
    expect(transistor(text, "PNP")).toMatchObject({ is: 1.5e-14, bf: 250, vaf: 60 })
  })

  it("has SPICE's defaults for what it leaves out", () => {
    expect(transistor(".model X NPN")).toMatchObject({ is: 1e-16, bf: 100, br: 1, vaf: Infinity, vje: 0.75, mje: 0.33, xcjc: 1, bvcbo: Infinity, xtb: 0 })
    expect(transistor(".model X NPN(Bf=50)")).toMatchObject({ ...BJT, bf: 50 })
  })
})

describe("a MOSFET's card", () => {
  it("is LTspice's VDMOS, its body diode with it", () => {
    const { mos, body, unused } = mosfet(".model X VDMOS(Rg=3 Vto=1.8 Rd=12m Rs=8m Rb=5m Kp=60 Cgdmax=1.5n Cgdmin=0.1n A=0.4 Cgs=1.6n Cjo=1.2n Is=88p mfg=Someone Vds=55 Ron=22m Qg=48n)")
    expect(mos).toMatchObject({ rg: 3, vto: 1.8, rd: 0.012, rs: 0.008, kp: 60, cgdmax: 1.5e-9, cgdmin: 1e-10, a: 0.4, cgs: 1.6e-9 })
    // RB is the body diode's resistance, RS the source's.
    expect(body).toMatchObject({ rs: 0.005, cjo: 1.2e-9, is: 8.8e-11 })
    expect(unused).toEqual([])
  })

  it("has the threshold's magnitude for a P-channel, and no other part takes it", () => {
    const text = ".model X VDMOS(pchan Vto=-3 Kp=12 Vtotc=5m)"
    expect(mosfet(text, "PMOS").mos).toMatchObject({ vto: 3, kp: 12, vtotc: -0.005 })
    expect(readCard(text, "NMOS")).toMatch(/for a P-channel MOSFET, and this part is an N-channel/)
  })

  it("is of level 1 by its geometry: KP·W/L, and the gate's farads per metre of width", () => {
    const { mos, body } = mosfet(".model X NMOS(Level=1 Vto=2 Kp=20u W=2 L=2u Lambda=1m Cgso=1n Cgdo=0.2n Cbd=300p Pb=0.7 Is=1p)")
    expect(mos.kp).toBeCloseTo(20, 9)
    expect(mos).toMatchObject({ vto: 2, lambda: 1e-3 })
    expect(mos.cgs).toBeCloseTo(2e-9, 18)
    expect([mos.cgdmin, mos.cgdmax], "the same at any voltage").toEqual([mos.cgdmax, mos.cgdmin])
    expect(mos.cgdmax).toBeCloseTo(0.4e-9, 18)
    expect(body).toMatchObject({ cjo: 3e-10, vj: 0.7, is: 1e-12 })
  })
})

describe("what is said of a card that cannot be used", () => {
  it.each<[string, CardKind, string, RegExp]>([
    ["text without a card", "D", "hello", /no \.model card/],
    ["a subcircuit", "NMOS", ".subckt FET 1 2 3\nM1 1 2 3 3 X\n.ends", /subcircuit/],
    ["a card for another part", "NPN", ".model X D(Is=1n)", /for a diode, and this part is an NPN transistor/],
    ["a card that builds on another", "D", ".model X ako:Y D(Is=1n)", /AKO/],
    ["a formula for a number", "D", ".model X D(Is={IS0})", /Is is not a number: \{IS0\}/],
    ["a saturation current of nothing", "NPN", ".model X NPN(Is=0)", /IS must be above zero/],
    ["LTspice's diode of straight lines", "D", ".model X D(Ron=1 Vfwd=0.6)", /straight-line/],
    ["a transistor of another level", "NPN", ".model X NPN(Level=504 Is=1f)", /level 504/],
    ["a MOSFET of another level", "NMOS", ".model X NMOS(Level=8 Vth0=0.5)", /level 8/],
    ["a device there is no model of", "NPN", ".model X NJF(Beta=1m)", /NJF cards are not supported/],
    ["an overlap longer than the channel", "NMOS", ".model X NMOS(L=2u LD=1u)", /LD leaves no channel/],
  ])("%s", (_, wants, text, message) => {
    expect(readCard(text, wants)).toMatch(message)
  })

  it("nothing, of no text", () => {
    expect(readCard(undefined, "D")).toBeNull()
    expect(readCard("  \n", "D")).toBeNull()
  })
})
