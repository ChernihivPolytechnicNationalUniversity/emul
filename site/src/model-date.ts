import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import path from "node:path"

const generated = Object.values(import.meta.glob<{ default: Record<string, string> }>("./data/model-dates.json", { eager: true }))[0]?.default

function repoRoot(): string | null {
  for (let dir = process.cwd(); dir !== path.dirname(dir); dir = path.dirname(dir)) if (existsSync(path.join(dir, "src/schematic/components"))) return dir
  return null
}

export function modelDate(file: string): string | null {
  if (generated) return generated[file] ?? null
  const root = repoRoot()
  if (!root) return null
  try {
    return execFileSync("git", ["log", "-1", "--format=%cs", "--", `src/schematic/components/${file}.ts`], { cwd: root, encoding: "utf8" }).trim() || null
  } catch {
    return null
  }
}
