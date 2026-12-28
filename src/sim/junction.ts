export const JUNCTION_VT = 0.025852
/** A BJT's saturation current and reverse beta (Ebers–Moll transport; the forward beta is the part's). */
export const Q_IS = 1e-14
export const Q_BR = 3
const REFERENCE_AMPS = 0.01

export function saturationCurrent(vf: number, n: number, vt = JUNCTION_VT) {
  return REFERENCE_AMPS / (Math.exp(vf / (n * vt)) - 1)
}

export function junctionDropAt10mA(is: number, n: number) {
  return n * JUNCTION_VT * Math.log(REFERENCE_AMPS / is + 1)
}
