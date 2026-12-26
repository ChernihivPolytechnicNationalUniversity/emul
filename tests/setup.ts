import { relative } from "node:path"
import { afterAll, expect } from "vitest"
import { loadAllDefs } from "@/schematic/registry"
import { noteParts, readPartsByTest, unlisted } from "./lib/parts-asked"

// Tests read the whole catalogue at once; a page loads parts as they are wanted (src/schematic/registry.ts).
await loadAllDefs()

const asked = globalThis.__partsAsked = new Set<string>()
afterAll(() => {
  const file = relative(process.cwd(), expect.getState().testPath!)
  const listed = readPartsByTest()[file]
  const missing = unlisted(asked, listed)
  if (missing.length && process.env.CI) throw new Error(`${file} now uses ${missing.join(", ")}, so an edit of them would not select it. Run it once without CI and commit tests/data/parts-by-test.json`)
  if (missing.length || !listed) noteParts(file, [...asked])
})

expect.extend({
  toBeNear(received: number, want: number, tol: number) {
    const pass = Math.abs(received - want) <= tol
    return {
      pass,
      message: () => `expected ${received} ${pass ? "not " : ""}to be within ±${tol} of ${want}`,
      actual: received,
      expected: want,
    }
  },
  toBeNearRel(received: number, want: number, rel: number) {
    const pass = want === 0 ? Math.abs(received) <= rel : Math.abs(received - want) / Math.abs(want) <= rel
    return {
      pass,
      message: () => `expected ${received} ${pass ? "not " : ""}to be within ${rel * 100}% of ${want}`,
      actual: received,
      expected: want,
    }
  },
})

interface NearMatchers<R = unknown> {
  toBeNear: (want: number, tol: number) => R
  toBeNearRel: (want: number, rel: number) => R
}

declare module "vitest" {
  interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown> extends NearMatchers<R> {}
}
