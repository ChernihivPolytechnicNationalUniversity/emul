/**
 * STM32 test programs of this folder, built by the build service's own code
 * (backend/worker/src/build.ts) with the worker's toolchain and HAL, in the emul-stm32 image
 * (firmware/stm32/Dockerfile): `pnpm firmware-stm32`. ELFs land in firmware/stm32/build/.
 *
 *   onewire-uart   DS18B20 over USART1 in half-duplex on a Black Pill (tests/sim/ds18b20-boards.test.ts)
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

const PROGRAMS = [{ name: "onewire-uart", target: "stm32f411ce" }] as const

process.env.ST_ROOT ??= "/opt/st"
process.env.HAL_ROOT ??= "/opt/hal"
process.env.TARGETS_DIR ??= path.join(import.meta.dirname, "..", "..", "backend", "worker", "targets")
const { build } = await import("../../backend/worker/src/build.ts")

const here = import.meta.dirname
const out = path.join(here, "build")
mkdirSync(out, { recursive: true })
let failed = 0
for (const p of PROGRAMS) {
  const dir = path.join(here, p.name)
  const files = readdirSync(dir).map((f) => ({ path: f, content: readFileSync(path.join(dir, f), "utf8") }))
  const result = await build(p.target, files, { opt: "-O2" })
  writeFileSync(path.join(out, `${p.name}.log`), result.log)
  if (!result.ok) {
    failed++
    console.log(`✗ ${p.name}: ${result.error}\n${result.log}`)
    continue
  }
  writeFileSync(path.join(out, `${p.name}.elf`), result.elf!)
  console.log(`✓ ${p.name}: ${result.elf!.length} B`)
}
process.exit(failed ? 1 : 0)
