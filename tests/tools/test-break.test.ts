/** Which lines `pnpm test:break` breaks, and how (scripts/test-break.mjs). */
import { describe, expect, it } from "vitest"
import { sitesIn, spread } from "../../scripts/test-break.mjs"

const every = () => true
const broken = (text: string, lines: (n: number) => boolean = every) => sitesIn("src/a.ts", text, lines).map(({ line, was, to }) => `${line}: ${was} → ${to}`)

describe("pnpm test:break", () => {
  it("breaks each line in one plain way", () => {
    expect(broken(`import { a } from "b"
type T = 0 | 1
export function f(x: number) {
  if (x < 3 && x > 1) go(x)
  if (x) stop()
  const y = x * 2
  let z = 0
  go(y)
  return y
}
`)).toEqual(["4: && → ||", "5: x → !(x)", "6: * → /", "7: 0 → 1", "8: go(y) → void 0", "9: return y → return undefined"])
  })

  it("leaves joined text, the log and untouched lines alone", () => {
    expect(broken('const a = "x" + b\nconsole.log(a)\nconst c = a === b\nconst d = a === b\n', (n) => n < 4)).toEqual(["3: === → !=="])
  })

  it("spreads the breakages over files and along each", () => {
    const sites = (n: number) => Array.from({ length: n }, (_, i) => ({ line: i }))
    expect(spread([sites(100), sites(1), []], 4).map((s) => s.line)).toEqual([25, 75, 0])
    expect(spread([sites(2)], 20)).toHaveLength(2)
  })
})
