import { readFileSync } from "node:fs"
import type { Reporter, TestModule } from "vitest/node"
import { inRepo } from "./parts-asked.ts"

export const MOST_CASES = 100
export const CASES = "tests/data/cases-per-file.json"

/** Fails the run when one file holds more cases than a person can answer for. Files that did before are listed with their count, which only goes down. */
export function limitsCases(): Reporter {
  const listed: Record<string, number> = JSON.parse(readFileSync(CASES, "utf8"))
  const over: string[] = []
  return {
    onTestModuleCollected(module: TestModule) {
      const file = inRepo(module.moduleId)
      const cases = [...module.children.allTests()].length
      const most = Math.max(MOST_CASES, listed[file] ?? 0)
      if (cases > most) over.push(`${file} has ${cases} cases, ${most} at most: check a table in one test, or test less`)
    },
    onTestRunEnd() {
      for (const line of over) console.error(line)
      if (over.length) process.exitCode = 1
    },
  }
}
