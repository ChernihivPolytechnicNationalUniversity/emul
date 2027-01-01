export const FLAG = { NX: 1, UF: 2, OF: 4, DZ: 8, NV: 16 } as const
const QUIET = 0x7fc00000
const scratch = new DataView(new ArrayBuffer(8))

export const toBits = (v: number) => {
  if (v !== v) return QUIET
  scratch.setFloat32(0, v)
  return scratch.getInt32(0)
}
export const toFloat = (b: number) => {
  scratch.setInt32(0, b)
  return scratch.getFloat32(0)
}
const signalling = (b: number) => (b & 0x7fc00000) === 0x7f800000 && (b & 0x3fffff) !== 0
const isNan = (b: number) => (b & 0x7fffffff) > 0x7f800000

const SMALLEST = 2 ** -126
const RNE = 0
const RTZ = 1
const RDN = 2
const RUP = 3
const RMM = 4
const LARGEST = toFloat(0x7f7fffff)
const BEYOND = 2 ** 128

const next = (v: number) => (v === LARGEST ? BEYOND : toFloat(toBits(v) + 1))
const previous = (v: number) => toFloat(toBits(v) - 1)

/** Rounds the magnitude `m`, or a value a hair to the side of it that `rest` tells. */
function magnitude(m: number, rest: number, up: boolean, nearest: boolean, away: boolean) {
  if (m > BEYOND || (m === BEYOND && rest >= 0)) return up || nearest ? Infinity : LARGEST
  const r = Math.fround(m)
  const side = r > LARGEST ? -1 : m - r || rest
  if (side === 0) return r
  const low = side > 0 ? r : r > LARGEST ? LARGEST : previous(r)
  const high = side > 0 ? next(r) : r > LARGEST ? BEYOND : r
  let to = up ? high : low
  if (nearest) {
    const half = m - (low + high) / 2 || rest
    to = half > 0 || (half === 0 && (away || (toBits(low) & 1) !== 0)) ? high : low
  }
  return to === BEYOND ? Infinity : to
}

/** `v` carries the exact result, or the exact result with `rest` telling which side of `v` it lies on. */
function narrow(v: number, rest: number, mode: number): { bits: number; flags: number } {
  if (v !== v) return { bits: QUIET, flags: 0 }
  if (v === Infinity || v === -Infinity) return { bits: toBits(v), flags: 0 }
  if (v === 0 && rest === 0) return { bits: toBits(v), flags: 0 }
  const negative = v < 0 || (v === 0 && rest < 0)
  const m = Math.abs(v)
  const side = negative ? -rest : rest
  const nearest = mode === RNE || mode >= RMM
  const up = negative ? mode === RDN : mode === RUP
  const round = (scale: number) => magnitude(m * scale, side * scale, up, nearest, mode === RMM)
  const r = round(1)
  const bits = toBits(negative ? -r : r)
  if (r === m && side === 0) return { bits, flags: 0 }
  let flags: number = FLAG.NX
  if (r === Infinity || m > BEYOND || (m === BEYOND && side >= 0)) flags |= FLAG.OF
  else if (r < SMALLEST || (r === SMALLEST && m <= SMALLEST && round(2 ** 64) < SMALLEST * 2 ** 64)) flags |= FLAG.UF
  return { bits, flags }
}

export type FloatState = { fcsr: number }
const modeOf = (s: FloatState, rm: number) => (rm === 7 ? (s.fcsr >> 5) & 7 : rm)
function done(s: FloatState, r: { bits: number; flags: number }) {
  s.fcsr |= r.flags
  return r.bits
}
function invalid(s: FloatState) {
  s.fcsr |= FLAG.NV
  return QUIET
}

function sumRest(a: number, b: number, sum: number) {
  const t = sum - a
  return a - (sum - t) + (b - t)
}

export function arithmetic(s: FloatState, op: "+" | "-" | "*" | "/", x: number, y: number, rm: number) {
  if (signalling(x) || signalling(y)) return invalid(s)
  const a = toFloat(x)
  const b = toFloat(op === "-" ? y ^ 0x80000000 : y)
  const mode = modeOf(s, rm)
  if (a !== a || b !== b) return QUIET
  if (op === "*") {
    const v = a * b
    return v !== v ? invalid(s) : done(s, narrow(v, 0, mode))
  }
  if (op === "/") {
    const v = a / b
    if (v !== v) return invalid(s)
    if (b === 0 && Number.isFinite(a)) {
      s.fcsr |= FLAG.DZ
      return toBits(v)
    }
    if (!Number.isFinite(v) || v === 0) return done(s, narrow(v, 0, mode))
    const q = Math.fround(v)
    return done(s, narrow(v, Number.isFinite(q) && q * b === a ? 0 : v === q ? a / b - q || Math.sign(a - q * b) * Math.sign(b) : 0, mode))
  }
  const v = a + b
  if (v !== v) return invalid(s)
  if (v === 0 && a !== 0) return mode === RDN ? 0x80000000 | 0 : 0
  if (v === 0 && Object.is(a, -0) !== Object.is(b, -0)) return mode === RDN ? 0x80000000 | 0 : 0
  return done(s, narrow(v, Number.isFinite(v) ? sumRest(a, b, v) : 0, mode))
}

export function squareRoot(s: FloatState, x: number, rm: number) {
  const a = toFloat(x)
  if (signalling(x) || a < 0) return invalid(s)
  if (a !== a) return QUIET
  const v = Math.sqrt(a)
  const r = Math.fround(v)
  return done(s, narrow(v, Number.isFinite(v) && r === v && r * r !== a ? Math.sign(a - r * r) : 0, modeOf(s, rm)))
}

export function fused(s: FloatState, x: number, y: number, z: number, rm: number) {
  if (signalling(x) || signalling(y) || signalling(z)) return invalid(s)
  const a = toFloat(x)
  const b = toFloat(y)
  const c = toFloat(z)
  if ((Math.abs(a) === Infinity && b === 0) || (Math.abs(b) === Infinity && a === 0)) return invalid(s)
  if (a !== a || b !== b || c !== c) return QUIET
  const p = a * b
  const v = p + c
  if (v !== v) return invalid(s)
  const mode = modeOf(s, rm)
  if (v === 0 && (p !== 0 || Object.is(p, -0) !== Object.is(c, -0))) return mode === RDN ? 0x80000000 | 0 : 0
  return done(s, narrow(v, Number.isFinite(v) ? sumRest(p, c, v) : 0, mode))
}

export function extreme(s: FloatState, x: number, y: number, larger: boolean) {
  if (signalling(x) || signalling(y)) s.fcsr |= FLAG.NV
  if (isNan(x)) return isNan(y) ? QUIET : y
  if (isNan(y)) return x
  const a = toFloat(x)
  const b = toFloat(y)
  if (a === b) return larger ? x & y : x | y
  return a > b === larger ? x : y
}

export function compare(s: FloatState, op: "feq" | "flt" | "fle", x: number, y: number) {
  if (isNan(x) || isNan(y)) {
    if (op !== "feq" || signalling(x) || signalling(y)) s.fcsr |= FLAG.NV
    return 0
  }
  const a = toFloat(x)
  const b = toFloat(y)
  return (op === "feq" ? a === b : op === "flt" ? a < b : a <= b) ? 1 : 0
}

export function toInteger(s: FloatState, x: number, signed: boolean, rm: number) {
  const v = toFloat(x)
  const low = signed ? -(2 ** 31) : 0
  const high = signed ? 2 ** 31 - 1 : 2 ** 32 - 1
  if (v !== v) {
    s.fcsr |= FLAG.NV
    return high | 0
  }
  const mode = modeOf(s, rm)
  let r = mode === RTZ ? Math.trunc(v) : mode === RDN ? Math.floor(v) : mode === RUP ? Math.ceil(v) : Math.sign(v) * Math.round(Math.abs(v))
  if (mode === RNE && Math.abs(v - Math.trunc(v)) === 0.5) r = 2 * Math.round(v / 2)
  if (r < low || r > high) {
    s.fcsr |= FLAG.NV
    return (r < low ? low : high) | 0
  }
  if (r !== v) s.fcsr |= FLAG.NX
  return r | 0
}

export const fromInteger = (s: FloatState, v: number, signed: boolean, rm: number) => done(s, narrow(signed ? v : v >>> 0, 0, modeOf(s, rm)))

export function classify(b: number) {
  const negative = b < 0
  const exponent = (b >>> 23) & 255
  const fraction = b & 0x7fffff
  if (exponent === 255 && fraction) return signalling(b) ? 0x100 : 0x200
  const kind = exponent === 255 ? 0 : exponent ? 1 : fraction ? 2 : 3
  return 1 << (negative ? kind : 7 - kind)
}
