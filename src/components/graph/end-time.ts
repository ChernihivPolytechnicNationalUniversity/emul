/** A run no shorter than the finest step the solver takes, and no longer than its clock still counts those steps. */
const SHORTEST = 1e-9
const LONGEST = 1e4

const PREFIXES: Record<string, number> = { "": 1, m: 1e-3, u: 1e-6, µ: 1e-6, μ: 1e-6, n: 1e-9 }

/** Seconds as the field shows them: "10 ms", "2.5 s". */
export function endText(seconds: number): string {
  const prefix = seconds >= 1 ? "" : seconds >= 1e-3 ? "m" : seconds >= 1e-6 ? "µ" : "n"
  return `${Number((seconds / PREFIXES[prefix]).toPrecision(9))} ${prefix}s`
}

/** The seconds a text means, null when it means none a run can go. A bare number is in what the field showed: "20" over "10 ms" is 20 ms. */
export function parseEnd(text: string, shown: number): number | null {
  const m = /^\s*(\d+[.,]?\d*|[.,]\d+)\s*(?:([mnuµμ]?)s)?\s*$/.exec(text)
  if (!m) return null
  const prefix = m[2] ?? endText(shown).split(" ")[1].slice(0, -1)
  const seconds = Number((Number(m[1].replace(",", ".")) * PREFIXES[prefix]).toPrecision(12))
  return seconds >= SHORTEST && seconds <= LONGEST ? seconds : null
}
