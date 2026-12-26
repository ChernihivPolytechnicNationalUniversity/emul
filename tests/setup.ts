import { expect } from "vitest"
import { loadAllDefs } from "@/schematic/registry"

// Tests read the whole catalogue at once; a page loads parts as they are wanted (src/schematic/registry.ts).
await loadAllDefs()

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
