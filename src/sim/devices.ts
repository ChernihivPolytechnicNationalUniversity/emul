/**
 * Semiconductors as SPICE has them, for the graph's analyses: what a diode, a bipolar transistor and
 * a power MOSFET conduct at their voltages, the charge they hold there, and how both change with
 * temperature. The fields of a model are SPICE's parameters by name, at `tnom`; `…At` gives the ones
 * at another temperature, and the laws take those. Voltages, currents and charges are an NPN's and
 * an N-channel's: a PNP and a P-channel are their mirror image.
 *
 * The laws are the ones LTspice was measured to have: Berkeley SPICE's diode with the
 * recombination and high-injection currents, the Gummel–Poon transistor, and the VDMOS transistor.
 */

/** Boltzmann's constant over the electron's charge, V/K. */
const K_OVER_Q = 8.617333262e-5
const ZERO_CELSIUS = 273.15
/** The temperature a model's parameters are for unless it says otherwise, °C. */
export const NOMINAL = 27
/** SPICE's own reference for a silicon junction's built-in voltage and capacitance, K. */
const REFERENCE = 300.15

export type DiodeModel = {
  /** Saturation current (A), emission coefficient, series resistance (Ω). */
  is: number
  n: number
  rs: number
  /** Where high injection halves the slope, A. */
  ikf: number
  /** Recombination current (A) and its emission coefficient. */
  isr: number
  nr: number
  /** Breakdown: `ibv` amps at `bv` volts, and `nbv` thermal voltages for each e-fold more. */
  bv: number
  ibv: number
  nbv: number
  /** Transit time (s); depletion capacitance at 0 V (F), built-in voltage, grading, and the share of that voltage it goes on straight from. */
  tt: number
  cjo: number
  vj: number
  m: number
  fc: number
  /** Band gap (eV) and the exponent of temperature, for the saturation current. */
  eg: number
  xti: number
  /** Temperature coefficients of `rs` and `bv`, 1/K and 1/K². */
  trs1: number
  trs2: number
  tbv1: number
  tbv2: number
  tnom: number
}

export type BjtModel = {
  /** Transport saturation current (A), forward gain, emission, Early voltage (V) and high-injection knee (A). */
  is: number
  bf: number
  nf: number
  vaf: number
  ikf: number
  /** Base-emitter leakage (A) and its emission coefficient. */
  ise: number
  ne: number
  /** The same in reverse, collector and emitter swapped. */
  br: number
  nr: number
  var: number
  ikr: number
  isc: number
  nc: number
  /** The knee's exponent. */
  nk: number
  /** Base resistance at low current, at high current, and the base current halfway (A); emitter's and collector's (Ω). */
  rb: number
  rbm: number
  irb: number
  re: number
  rc: number
  /** Forward transit time (s), and how it grows with current (`xtf`, `itf`) and with the collector's voltage (`vtf`); reverse. */
  tf: number
  xtf: number
  vtf: number
  itf: number
  tr: number
  /** Depletion capacitances: emitter's and collector's, and the share of the collector's that is inside the base resistance. */
  cje: number
  vje: number
  mje: number
  cjc: number
  vjc: number
  mjc: number
  xcjc: number
  fc: number
  /** Collector-base avalanche: volts, and Miller's exponent; base-emitter breakdown as a diode's. */
  bvcbo: number
  nbvcbo: number
  bvbe: number
  ibvbe: number
  nbvbe: number
  /** Exponent of temperature of the gain; band gap and exponent of the saturation current. */
  xtb: number
  eg: number
  xti: number
  tnom: number
}

/** A power MOSFET with its gate's charge. Its body diode is a diode of its own (`bodyDiode`). */
export type MosModel = {
  /** Threshold (V, positive for an enhancement one), transconductance (A/V²), channel-length modulation (1/V). */
  vto: number
  kp: number
  lambda: number
  /** How much sooner than a square law the channel saturates. */
  mtriode: number
  /** Volts of gate drive the current falls by a factor of e below the threshold. */
  ksubthres: number
  /** Loss of mobility with gate drive, 1/V. */
  theta: number
  rd: number
  rs: number
  rg: number
  /** Drain to source, in parallel with the channel (Ω). */
  rds: number
  /** Gate-source capacitance; gate-drain at its least and most, and how fast it goes from one to the other (1/V). */
  cgs: number
  cgdmin: number
  cgdmax: number
  a: number
  /** Exponent of temperature of `kp`; the threshold's drift (V/K), silicon's own when not given. */
  bex: number
  vtotc: number | undefined
  tnom: number
}

export const DIODE: DiodeModel = { is: 1e-14, n: 1, rs: 0, ikf: Infinity, isr: 0, nr: 2, bv: Infinity, ibv: 1e-10, nbv: 1, tt: 0, cjo: 0, vj: 1, m: 0.5, fc: 0.5, eg: 1.11, xti: 3, trs1: 0, trs2: 0, tbv1: 0, tbv2: 0, tnom: NOMINAL }

export const BJT: BjtModel = {
  is: 1e-16, bf: 100, nf: 1, vaf: Infinity, ikf: Infinity, ise: 0, ne: 1.5, br: 1, nr: 1, var: Infinity, ikr: Infinity, isc: 0, nc: 2, nk: 0.5,
  rb: 0, rbm: NaN, irb: Infinity, re: 0, rc: 0, tf: 0, xtf: 0, vtf: Infinity, itf: 0, tr: 0,
  cje: 0, vje: 0.75, mje: 0.33, cjc: 0, vjc: 0.75, mjc: 0.33, xcjc: 1, fc: 0.5,
  bvcbo: Infinity, nbvcbo: 5, bvbe: Infinity, ibvbe: 1e-10, nbvbe: 1, xtb: 0, eg: 1.11, xti: 3, tnom: NOMINAL,
}

export const MOS: MosModel = { vto: 0, kp: 1, lambda: 0, mtriode: 1, ksubthres: 0, theta: 0, rd: 0, rs: 0, rg: 0, rds: Infinity, cgs: 0, cgdmin: 0, cgdmax: 0, a: 1, bex: -1.5, vtotc: undefined, tnom: NOMINAL }

/** `vt`: the thermal voltage. `top…`: the exponents past which a junction's current goes on straight (`exponential`). */
export type DiodeAt = DiodeModel & { vt: number; top: number; topBv: number }
export type BjtAt = BjtModel & { vt: number; top: number }
export type MosAt = MosModel & { vt: number }

const kelvin = (celsius: number) => celsius + ZERO_CELSIUS

export const thermalVolts = (celsius: number) => K_OVER_Q * kelvin(celsius)

/** The current past which a junction's exponential goes on as a straight line, A: no circuit gets there, but Newton's guesses do. */
const LAST_AMPS = 1e6
const lastExponent = (amps: number) => Math.log(LAST_AMPS / amps)

/** What a saturation current grows by from `from` to `to` kelvin, for the emission coefficient `n`. */
function saturationGrowth(from: number, to: number, eg: number, xti: number, n: number): number {
  const r = to / from
  return Math.exp(((r - 1) * eg) / (n * K_OVER_Q * to)) * r ** (xti / n)
}

/** Silicon's band gap at a temperature, eV. */
const bandGap = (t: number) => 1.16 - (7.02e-4 * t * t) / (t + 1108)

/** What silicon's intrinsic carriers take off a built-in voltage at a temperature, V. */
function intrinsicShift(t: number): number {
  const kt = K_OVER_Q * t
  return -2 * kt * (1.5 * Math.log(t / REFERENCE) - bandGap(t) / (2 * kt) + bandGap(REFERENCE) / (2 * K_OVER_Q * REFERENCE))
}

/** A junction built for less than this share of its nominal voltage stays there: past it, SPICE's law for silicon takes a Schottky's below zero. */
const LEAST_BUILT_IN = 0.1

/** A junction's built-in voltage and its capacitance at 0 V, given at `from` kelvin, at `to`. */
function junctionAt(c: number, v: number, m: number, from: number, to: number): [c: number, v: number] {
  const base = ((v - intrinsicShift(from)) * REFERENCE) / from
  const now = Math.max(LEAST_BUILT_IN * v, intrinsicShift(to) + (to / REFERENCE) * base)
  const factor = (t: number, at: number) => 1 + m * (4e-4 * (t - REFERENCE) - (at - base) / base)
  return [(c / factor(from, v)) * factor(to, now), now]
}

/** A grading of 1 has no charge to go with it, and SPICE stops short of it too. */
const MOST_GRADING = 0.9

export function diodeAt(model: DiodeModel, celsius: number): DiodeAt {
  const [from, to] = [kelvin(model.tnom), kelvin(celsius)]
  const vt = K_OVER_Q * to
  const d = to - from
  const m = Math.min(MOST_GRADING, model.m)
  const is = model.is * saturationGrowth(from, to, model.eg, model.xti, model.n)
  const [cjo, vj] = junctionAt(model.cjo, model.vj, m, from, to)
  return {
    ...model,
    is,
    isr: model.isr * saturationGrowth(from, to, model.eg, model.xti, model.nr),
    rs: model.rs * (1 + d * (model.trs1 + d * model.trs2)),
    bv: model.bv * (1 + d * (model.tbv1 + d * model.tbv2)),
    cjo,
    vj,
    m,
    vt,
    top: lastExponent(is),
    topBv: lastExponent(model.ibv),
  }
}

export function bjtAt(model: BjtModel, celsius: number): BjtAt {
  const [from, to] = [kelvin(model.tnom), kelvin(celsius)]
  const vt = K_OVER_Q * to
  const gain = (to / from) ** model.xtb
  const mje = Math.min(MOST_GRADING, model.mje)
  const mjc = Math.min(MOST_GRADING, model.mjc)
  const [cje, vje] = junctionAt(model.cje, model.vje, mje, from, to)
  const [cjc, vjc] = junctionAt(model.cjc, model.vjc, mjc, from, to)
  // SPICE scales the leakages by the whole current's exponential, taken to 1/n.
  const grown = (n: number) => saturationGrowth(from, to, model.eg, model.xti, n)
  const is = model.is * grown(1)
  return { ...model, is, bf: model.bf * gain, br: model.br * gain, ise: (model.ise * grown(model.ne)) / gain, isc: (model.isc * grown(model.nc)) / gain, rbm: model.rbm > 0 ? Math.min(model.rbm, model.rb) : model.rb, cje, vje, mje, cjc, vjc, mjc, vt, top: lastExponent(is) }
}

/** `pChannel`: silicon's drift of the threshold is not the same for both, and what is a P-channel's comes as the magnitude it has here. */
export function mosAt(model: MosModel, celsius: number, pChannel: boolean): MosAt {
  const [from, to] = [kelvin(model.tnom), kelvin(celsius)]
  // SPICE's level 1: the gap's half, and half of what the surface potential of 0.6 V moves by.
  const [, surface] = junctionAt(0, 0.6, 0.5, from, to)
  const silicon = ((pChannel ? -1 : 1) * (bandGap(from) - bandGap(to)) + surface - 0.6) / 2
  const drift = model.vtotc === undefined ? silicon : model.vtotc * (to - from)
  return { ...model, vto: model.vto + drift, kp: model.kp * (to / from) ** model.bex, vt: K_OVER_Q * to }
}

/** e^x, going on along its tangent past `top`. `EXP[0]` the value, `EXP[1]` the slope. */
const EXP = new Float64Array(2)
function exponential(x: number, top: number) {
  if (x <= top) EXP[0] = EXP[1] = Math.exp(x)
  else {
    EXP[1] = Math.exp(top)
    EXP[0] = EXP[1] * (1 + x - top)
  }
}

/** The charge of a depletion layer and its capacitance at `v` volts forward, added to `out[at]` and `out[at + 1]`. */
function depletion(v: number, c: number, vj: number, m: number, fc: number, out: Float64Array, at: number) {
  if (c === 0) return
  if (v < fc * vj) {
    const arg = 1 - v / vj
    const s = arg ** -m
    out[at] += (c * vj * (1 - arg * s)) / (1 - m)
    out[at + 1] += c * s
    return
  }
  const f1 = (vj * (1 - (1 - fc) ** (1 - m))) / (1 - m)
  const f2 = (1 - fc) ** (1 + m)
  const f3 = 1 - fc * (1 + m)
  out[at] += c * f1 + (c / f2) * (f3 * (v - fc * vj) + (m / (2 * vj)) * (v * v - fc * fc * vj * vj))
  out[at + 1] += (c / f2) * (f3 + (m * v) / vj)
}

/** A diode at `v` volts forward, without its `rs`. `out`: current, conductance, charge, capacitance. */
export function diodeLaw(d: DiodeAt, v: number, out: Float64Array) {
  exponential(v / (d.n * d.vt), d.top)
  let i = d.is * (EXP[0] - 1)
  let g = (d.is * EXP[1]) / (d.n * d.vt)
  if (d.ikf !== Infinity && i > 0) {
    const share = Math.sqrt(d.ikf / (d.ikf + i))
    g *= share * (1 - i / (2 * (d.ikf + i)))
    i *= share
  }
  if (d.isr) {
    exponential(v / (d.nr * d.vt), d.top)
    const [x, dx] = [d.isr * (EXP[0] - 1), (d.isr * EXP[1]) / (d.nr * d.vt)]
    const room = 1 - v / d.vj
    const square = room * room + 0.005
    const k = square ** (d.m / 2)
    i += x * k
    g += dx * k - (x * k * d.m * room) / (d.vj * square)
  }
  if (d.bv !== Infinity) {
    exponential(-(v + d.bv) / (d.nbv * d.vt), d.topBv)
    i -= d.ibv * EXP[0]
    g += (d.ibv * EXP[1]) / (d.nbv * d.vt)
  }
  out[0] = i
  out[1] = g
  out[2] = d.tt * i
  out[3] = d.tt * g
  depletion(v, d.cjo, d.vj, d.m, d.fc, out, 2)
}

/** How near its collector-base breakdown a transistor's multiplication is followed: 1 − (v / bvcbo)^n no less than this. */
export const LEAST_ROOM = 1e-7

/**
 * A transistor at its junctions' voltages, base to emitter and base to collector, without its
 * resistances. `out`: collector and base current; their slopes with `vbe` and `vbc`, the
 * collector's first; the charge base to emitter and its slopes with both; base to collector and
 * its slope; how many times over the base charge is, which the base resistance goes by.
 */
export function bjtLaw(q: BjtAt, vbe: number, vbc: number, out: Float64Array) {
  const { vt, top } = q
  exponential(vbe / (q.nf * vt), top)
  const f = q.is * (EXP[0] - 1)
  const gf = (q.is * EXP[1]) / (q.nf * vt)
  exponential(vbc / (q.nr * vt), top)
  const r = q.is * (EXP[0] - 1)
  const gr = (q.is * EXP[1]) / (q.nr * vt)
  // The base's charge against what it is at rest: the Early effect, and high injection.
  const q1 = 1 / (1 - vbc / q.vaf - vbe / q.var)
  const q2 = f / q.ikf + r / q.ikr
  let qb = q1
  let qbe = (q1 * q1) / q.var
  let qbc = (q1 * q1) / q.vaf
  if (q.ikf !== Infinity || q.ikr !== Infinity) {
    const inner = Math.max(1e-6, 1 + 4 * q2)
    const s = inner ** q.nk
    const ds = (4 * q.nk * s) / inner
    qb = (q1 * (1 + s)) / 2
    qbe = (qbe * (1 + s)) / 2 + (q1 * ds * gf) / q.ikf / 2
    qbc = (qbc * (1 + s)) / 2 + (q1 * ds * gr) / q.ikr / 2
  }
  const it = (f - r) / qb
  let ic = it - r / q.br
  let ib = f / q.bf + r / q.br
  let icBe = (gf - it * qbe) / qb
  let icBc = (-gr - it * qbc) / qb - gr / q.br
  let ibBe = gf / q.bf
  let ibBc = gr / q.br
  if (q.ise) {
    exponential(vbe / (q.ne * vt), top)
    ib += q.ise * (EXP[0] - 1)
    ibBe += (q.ise * EXP[1]) / (q.ne * vt)
  }
  if (q.isc) {
    exponential(vbc / (q.nc * vt), top)
    const leak = q.isc * (EXP[0] - 1)
    const g = (q.isc * EXP[1]) / (q.nc * vt)
    ic -= leak
    ib += leak
    icBc -= g
    ibBc += g
  }
  if (vbc < 0 && q.bvcbo !== Infinity) {
    // Every carrier through the collector junction knocks out more: the holes go to the base.
    const part = (-vbc / q.bvcbo) ** q.nbvcbo
    const room = Math.max(LEAST_ROOM, 1 - part)
    const more = part / room
    const dMore = (-q.nbvcbo * part) / (-vbc * room * room)
    const [extra, extraBe, extraBc] = [more * ic, more * icBe, more * icBc + dMore * ic]
    ic += extra
    icBe += extraBe
    icBc += extraBc
    ib -= extra
    ibBe -= extraBe
    ibBc -= extraBc
  }
  if (q.bvbe !== Infinity) {
    exponential(-(vbe + q.bvbe) / (q.nbvbe * vt), top)
    ib -= q.ibvbe * EXP[0]
    ibBe += (q.ibvbe * EXP[1]) / (q.nbvbe * vt)
  }
  out[0] = ic
  out[1] = ib
  out[2] = icBe
  out[3] = icBc
  out[4] = ibBe
  out[5] = ibBc
  let slow = 0
  let slowBe = 0
  let slowBc = 0
  if (q.xtf && f > 0) {
    const share = q.itf ? f / (f + q.itf) : 1
    slow = q.xtf * share * share * Math.exp(Math.min(vbc / (1.44 * q.vtf), 50))
    slowBe = q.itf ? (2 * slow * q.itf * gf) / (f * (f + q.itf)) : 0
    slowBc = slow / (1.44 * q.vtf)
  }
  const held = (q.tf * f * (1 + slow)) / qb
  out[6] = held
  out[7] = (q.tf * (gf * (1 + slow) + f * slowBe) - held * qbe) / qb
  out[8] = (q.tf * f * slowBc - held * qbc) / qb
  depletion(vbe, q.cje, q.vje, q.mje, q.fc, out, 6)
  out[9] = q.tr * r
  out[10] = q.tr * gr
  depletion(vbc, q.cjc * q.xcjc, q.vjc, q.mjc, q.fc, out, 9)
  out[11] = qb
}

const OUTER = new Float64Array(2)

/** The part of the collector's depletion charge outside the base resistance, at `v` volts from the base pin to the collector: charge and capacitance, until the next call. */
export function outerCollectorLaw(q: BjtAt, v: number): Float64Array {
  OUTER.fill(0)
  depletion(v, q.cjc * (1 - q.xcjc), q.vjc, q.mjc, q.fc, OUTER, 0)
  return OUTER
}

/** The base resistance at a base current and a base charge (`bjtLaw`), Ω. */
export function baseOhms(q: BjtAt, ib: number, qb: number): number {
  if (q.irb === Infinity) return q.rbm + (q.rb - q.rbm) / qb
  const share = Math.max(ib / q.irb, 1e-9)
  const z = (Math.sqrt(1 + 14.59025 * share) - 1) / 2.4317 / Math.sqrt(share)
  const t = Math.tan(z)
  return q.rbm + (3 * (q.rb - q.rbm) * (t - z)) / (z * t * t)
}

/** A MOSFET's channel at `vgs` and `vds` ≥ 0. `out`: current, slope with the gate, slope with the drain. Returns whether it is off (0), ohmic (1) or saturated (3). */
export function channelLaw(m: MosAt, vgs: number, vds: number, out: Float64Array): number {
  let drive = vgs - m.vto
  let slope = 1
  if (m.ksubthres > 0) {
    const x = drive / m.ksubthres
    // ln(1 + e^x), which e^x cannot overflow.
    drive = x > 40 ? drive : m.ksubthres * Math.log1p(Math.exp(x))
    slope = 1 / (1 + Math.exp(-x))
  }
  if (!(drive > 0)) {
    out[0] = out[1] = out[2] = 0
    return 0
  }
  const at = vds * m.mtriode
  const ohmic = at < drive
  const shape = ohmic ? at * (drive - at / 2) : (drive * drive) / 2
  const clm = 1 + m.lambda * vds
  const worn = 1 / (1 + m.theta * drive)
  const id = m.kp * shape * clm * worn
  out[0] = id
  out[1] = slope * (m.kp * (ohmic ? at : drive) * clm * worn - id * worn * m.theta)
  out[2] = m.kp * worn * ((ohmic ? m.mtriode * (drive - at) * clm : 0) + shape * m.lambda)
  return ohmic ? 1 : 3
}

/** The charge from gate to drain and its capacitance at `v` volts: most under a gate that is above the drain, least where the drain has drawn the channel's end back. */
export function gateDrainLaw(m: MosAt, v: number, out: Float64Array) {
  const s = (m.cgdmax - m.cgdmin) / (1 + Math.PI / 2)
  const y = m.cgdmax - s
  const x = m.a * v
  if (v > 0) {
    // ln cosh x, which cosh cannot overflow.
    out[0] = (s / m.a) * (x + Math.log1p(Math.exp(-2 * x)) - Math.LN2) + y * v
    out[1] = s * Math.tanh(x) + y
  } else {
    out[0] = s * (v * Math.atan(x) - Math.log1p(x * x) / (2 * m.a)) + y * v
    out[1] = s * Math.atan(x) + y
  }
}

/** The voltage past which a junction's current runs away from Newton's straight lines. */
export const critical = (nvt: number, is: number) => nvt * Math.log(nvt / (Math.SQRT2 * is))

/** SPICE's limit on how far a junction's voltage may go in one iteration: past `crit`, no further than the current grows in proportion. */
function limited(to: number, from: number, nvt: number, crit: number): number {
  if (to <= crit || Math.abs(to - from) <= 2 * nvt) return to
  if (from <= 0) return nvt * Math.log(to / nvt)
  const arg = 1 + (to - from) / nvt
  return arg > 0 ? from + nvt * Math.log(arg) : crit
}

/** The voltage a junction is taken at next, when Newton would have it go `from` → `to`; in breakdown too, the same the other way round. */
export function limitDiode(d: DiodeAt, to: number, from: number): number {
  const nvt = d.n * d.vt
  if (d.bv !== Infinity) {
    const back = d.nbv * d.vt
    if (to < Math.min(0, 10 * back - d.bv)) return -limited(-(to + d.bv), -(from + d.bv), back, critical(back, d.ibv)) - d.bv
  }
  return limited(to, from, nvt, critical(nvt, d.is))
}

export const limitBase = (q: BjtAt, to: number, from: number): number => limited(to, from, q.nf * q.vt, critical(q.nf * q.vt, q.is))

/** The same for the collector junction; into avalanche, no further than takes the multiplication up fourfold. */
export function limitCollector(q: BjtAt, to: number, from: number): number {
  if (to < 0 && q.bvcbo !== Infinity) {
    const room = (v: number) => 1 - (Math.max(0, -v) / q.bvcbo) ** q.nbvcbo
    const least = Math.max(LEAST_ROOM, room(from) / 4)
    if (room(to) < least) return -q.bvcbo * (1 - least) ** (1 / q.nbvcbo)
  }
  return limited(to, from, q.nr * q.vt, critical(q.nr * q.vt, q.is))
}
