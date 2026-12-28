/** Units that take a prefix, with the spellings a field takes for them. "%" and "°C" stand as they are. */
const SPELLINGS: Record<string, readonly string[]> = { s: ["s"], V: ["V", "v"], Ω: ["Ω", "\u2126", "ohms", "ohm", "Ohm", "R"], A: ["A"], Hz: ["Hz", "hz", "HZ"] }
/** "meg" is what SPICE has for a million. */
const PREFIXES: Record<string, number> = { n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, meg: 1e6, Meg: 1e6, MEG: 1e6, G: 1e9 }
/** The prefixes a field writes, for a value of at least so much. Nobody counts in kiloseconds. */
const WRITTEN = [["G", 1e9], ["M", 1e6], ["k", 1e3], ["", 1], ["m", 1e-3], ["µ", 1e-6], ["n", 0]] as const

const split = (value: number, unit: string): { prefix: string; scale: number } => {
  const size = Math.abs(value)
  if (!SPELLINGS[unit] || !size) return { prefix: "", scale: 1 }
  const [prefix] = WRITTEN.find(([, from]) => size >= from && (from <= 1 || unit !== "s"))!
  return { prefix, scale: PREFIXES[prefix] ?? 1 }
}

/** A value as a field shows it: "10 ms", "-2.5 V", "4.7 kΩ", "50 %". */
export function amountText(value: number, unit: string): string {
  const { prefix, scale } = split(value, unit)
  return `${Number((value / scale).toPrecision(9))} ${prefix}${unit}`.trimEnd()
}

/** The value a text means, null when it means none. A bare number is in what the field showed: "20" over "10 ms" is 20 ms. */
export function parseAmount(text: string, unit: string, shown: number): number | null {
  const m = /^\s*([-+−]?)(\d+[.,]?\d*|[.,]\d+)\s*(.*?)\s*$/.exec(text)
  if (!m) return null
  const [, sign, digits, rest] = m
  const named = SPELLINGS[unit]?.find((s) => rest.endsWith(s))
  const prefix = named ? rest.slice(0, -named.length) : rest === unit ? "" : rest
  let scale = 1
  if (!rest) scale = split(shown, unit).scale
  else if (prefix) {
    // "4.7k" is a resistance to anyone, "5 m" is not a time.
    if (!(prefix in PREFIXES) || (!named && (unit === "s" || !SPELLINGS[unit]))) return null
    scale = PREFIXES[prefix]
    if (scale > 1 && unit === "s") return null
  }
  const value = Number((Number(digits.replace(",", ".")) * scale).toPrecision(12))
  return sign && sign !== "+" ? -value : value
}
