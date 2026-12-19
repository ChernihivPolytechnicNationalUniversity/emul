import { execFileSync } from "node:child_process"
import path from "node:path"

const ROOT = path.resolve(import.meta.dirname, "../..")

export function modelDate(file: string): string | null {
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%cs", "--", `src/schematic/components/${file}.ts`], { cwd: ROOT, encoding: "utf8" }).trim()
    return out || null
  } catch {
    return null
  }
}
