import type { Reporter, TestModule } from "vitest/node"
import { inRepo } from "./parts-asked.ts"

const MOST_CASES = 100

/** Fails the run when one file holds more cases than a person can answer for. */
export function limitsCases(): Reporter {
  const over: string[] = []
  return {
    onTestModuleCollected(module: TestModule) {
      const cases = [...module.children.allTests()].length
      if (cases > MOST_CASES) over.push(`${inRepo(module.moduleId)} has ${cases} cases, ${MOST_CASES} at most: check a table in one test, or test less`)
    },
    onTestRunEnd() {
      for (const line of over) console.error(line)
      if (over.length) process.exitCode = 1
    },
  }
}
