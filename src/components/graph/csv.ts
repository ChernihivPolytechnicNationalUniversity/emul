import type { Curve } from "./graph-store"

export type CsvColumn = { name: string; curve: Curve }

/** Digits enough for the times of a second-long run a nanosecond apart, and for values past what the solver tells apart. */
const PLACE_DIGITS = 12
const VALUE_DIGITS = 9
/** Rows to one string: a run's text can be longer than a string may be. */
const ROWS = 10_000

const cell = (text: string) => (/[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text)
const digits = (v: number, n: number) => String(Number(v.toPrecision(n)))

/**
 * The curves as text, a row for each instant any of them has a point at; between its points a
 * curve is the straight line it was recorded as. Where one jumps there are two rows at one instant,
 * the value before and the one after. Empty cells: the curve is not there. In pieces, for a Blob.
 * `over`: what the first column holds, and `standsFor` what a place on the axis is there.
 */
export function csvOf(columns: readonly CsvColumn[], over = "t (s)", standsFor = (place: number) => place): string[] {
  const out: string[] = []
  let rows = [[over, ...columns.map((c) => c.name)].map(cell).join(",")]
  /** Each curve's next point, and how many of its points lie at the row's instant. */
  const next = columns.map(() => 0)
  const here = columns.map(() => 0)
  for (;;) {
    let t = Infinity
    columns.forEach(({ curve }, k) => {
      if (next[k] < curve.size && curve.t[next[k]] < t) t = curve.t[next[k]]
    })
    if (t === Infinity) break
    let most = 1
    columns.forEach(({ curve }, k) => {
      let n = 0
      while (next[k] + n < curve.size && curve.t[next[k] + n] === t) n++
      here[k] = n
      most = Math.max(most, n)
    })
    for (let row = 0; row < most; row++) {
      const cells = columns.map(({ curve }, k) => {
        const v = here[k] ? curve.v[next[k] + Math.min(row, here[k] - 1)] : between(curve, next[k], t)
        return v === null || Number.isNaN(v) ? "" : digits(v, VALUE_DIGITS)
      })
      rows.push([digits(standsFor(t), PLACE_DIGITS), ...cells].join(","))
    }
    columns.forEach((_, k) => (next[k] += here[k]))
    if (rows.length < ROWS) continue
    out.push(rows.join("\n") + "\n")
    rows = []
  }
  if (rows.length) out.push(rows.join("\n") + "\n")
  return out
}

/** The curve at `t`, which lies before its point `i` and after the one before that. */
function between({ t: times, v, size }: Curve, i: number, t: number): number | null {
  if (i === 0 || i >= size) return null
  return v[i - 1] + ((v[i] - v[i - 1]) * (t - times[i - 1])) / (times[i] - times[i - 1])
}
