/**
 * The sources the build service compiles into every program that the project does not have —
 * ST's HAL and CMSIS at the pinned tags, the chips' startup files and the service's own
 * "batteries" — copied where the site serves them (`/st/…`), so the debugger can step into
 * HAL_GPIO_Init or Reset_Handler and show the code. The paths mirror the build image's:
 * `/opt/st/<rest>` is served as `/st/<rest>`, `backend/worker/targets/<rest>` as
 * `/st/targets/<rest>` (src/debug/sources.ts maps them). Only what the chips of TARGETS
 * include is copied: the family's HAL, its device header and the CMSIS core.
 *
 *   pnpm st-sources <st root> <out dir>      e.g. pnpm st-sources /tmp/st public/st
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, relative, sep } from "node:path"
import { stTargets, TARGETS_DIR } from "./lib/st-targets"

const st = process.argv[2]
const out = process.argv[3]
if (!st || !out) {
  console.error("usage: pnpm st-sources <st root> <out dir>")
  process.exit(1)
}

const SOURCE = /\.(c|h|s|S|inc)$/
const files: string[] = []
let bytes = 0

function copy(from: string, to: string) {
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
  files.push(relative(out!, to).split(sep).join("/"))
  bytes += statSync(from).size
}

/** Every source file under a directory, into the same place under `to`. */
function tree(from: string, to: string, keep: (name: string) => boolean = (n) => SOURCE.test(n)) {
  if (!existsSync(from)) return
  for (const e of readdirSync(from, { withFileTypes: true })) {
    const p = join(from, e.name)
    if (e.isDirectory()) tree(p, join(to, e.name), keep)
    else if (keep(e.name)) copy(p, join(to, e.name))
  }
}

const licence = (dir: string) => copy(join(st!, dir, "LICENSE.md"), join(out!, dir, "LICENSE.md"))

// The CMSIS core headers every chip includes.
tree(join(st, "core", "Include"), join(out, "core", "Include"))
licence("core")
const targets = stTargets()
const families = new Set(targets.map((t) => t.family))
const devices = new Set(targets.map((t) => t.deviceHeader))
for (const family of families) {
  tree(join(st, family, "hal", "Src"), join(out, family, "hal", "Src"), (n) => SOURCE.test(n) && !n.includes("template"))
  tree(join(st, family, "hal", "Inc"), join(out, family, "hal", "Inc"))
  // The family header and the system header; of the device headers, only the targets'.
  tree(join(st, family, "cmsis", "Include"), join(out, family, "cmsis", "Include"), (n) => n === `stm32${family}xx.h` || n === `system_stm32${family}xx.h` || devices.has(n))
  licence(join(family, "hal"))
  licence(join(family, "cmsis"))
}
tree(TARGETS_DIR, join(out, "targets"), (n) => SOURCE.test(n) || n.endsWith(".ld") || n === "target.json")

const index = { files: files.sort(), bytes, families: [...families], devices: [...devices] }
writeFileSync(join(out, "index.json"), JSON.stringify(index, null, 2))
console.log(`${files.length} files, ${(bytes / 1e6).toFixed(1)} MB into ${relative(process.cwd(), out) || out}`)
