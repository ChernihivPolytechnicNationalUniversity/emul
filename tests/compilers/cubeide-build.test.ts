/** @module-tag slow */
import { execFile, execFileSync } from "node:child_process"
import { promisify } from "node:util"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import type { SourceFile, Stm32Target } from "emul-shared/source"
import type { PeripheralMap } from "@/debug/peripherals"
import { cubeIdeProject, type CubeIdeExport, type StSite } from "@/project/cubeide"
import { readCubeProject } from "@/project/cubemx"
import { template } from "@/project/template"
import { GRID } from "@/schematic/geometry"
import { builder } from "@/schematic/builder"
import { partKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { cubeIdeFolder } from "../lib/cubemx"

const ROOT = join(import.meta.dirname, "..", "..")
const ST = process.env.ST ?? join(homedir(), "tools", "st")
const TOOL = process.env.TOOL ?? join(homedir(), "tools", "arm-gnu-toolchain-14.2.rel1-x86_64-arm-none-eabi", "bin", "arm-none-eabi-")
const LEDS = ["LED1", "LED2", "LED3", "LED4"]
const TARGETS = join(ROOT, "backend", "worker", "targets")
const STM32 = readdirSync(TARGETS).filter((t): t is Stm32Target => t.startsWith("stm32"))
const CORE: Partial<Record<Stm32Target, string>> = { stm32f746ig: "cortex-m7", stm32l476rg: "cortex-m4" }

function siteFrom(dir: string): StSite {
  const index = JSON.parse(readFileSync(join(dir, "index.json"), "utf8")) as { files: string[] }
  return { files: index.files, read: async (path) => new Uint8Array(readFileSync(join(dir, path))) }
}

type Tool = "c.compiler" | "cpp.compiler" | "assembler"

function debugOption(cproject: string, tool: Tool, option: string): string[] {
  const block = new RegExp(`tool\\.${tool.replace(".", "\\.")}\\.option\\.${option}\\.\\d+"[^>]*>\\n((?:\\s*<listOptionValue[^\\n]*\\n)+)`).exec(cproject)
  return [...block![1]!.matchAll(/value="([^"]*)"/g)].map((m) => m[1]!)
}

const run = promisify(execFile)
const PARALLEL = 8

async function compileLikeCubeIde(dir: string, exported: CubeIdeExport, core: string): Promise<Buffer> {
  const cproject = readFileSync(join(dir, ".cproject"), "utf8")
  const fpu = /fpu\.value\.([\w-]+)"/.exec(cproject)![1]!
  const linker = /tool\.c\.linker\.option\.script\.\d+"[^>]*value="\$\{workspace_loc:\/\$\{ProjName\}\/([^}]+)\}"/.exec(cproject)![1]!
  const cpu = [`-mcpu=${core}`, "-mthumb", `-mfpu=${fpu}`, "-mfloat-abi=hard"]
  const flags = (tool: Tool) => [
    ...cpu,
    "-g3",
    "-O0",
    "-ffunction-sections",
    "-fdata-sections",
    ...debugOption(cproject, tool, "definedsymbols").map((d) => `-D${d}`),
    ...debugOption(cproject, tool, "includepaths").map((i) => `-I${i.replace(/^\.\.\/?/, "") || "."}`),
  ]
  const sources = exported.entries.map((e) => e.path.slice(exported.name.length + 1)).filter((f) => /\.(c|cpp|cc|s)$/i.test(f))
  mkdirSync(join(dir, "Debug"), { recursive: true })
  const compile = (source: string, i: number) => {
    const object = join("Debug", `${i}.o`)
    const args = /\.(cpp|cc)$/.test(source)
      ? ["g++", [...flags("cpp.compiler"), "-fno-exceptions", "-fno-rtti", "-fno-use-cxa-atexit"]]
      : /\.s$/i.test(source)
        ? ["gcc", [...flags("assembler"), "-x", "assembler-with-cpp"]]
        : ["gcc", [...flags("c.compiler"), "-std=gnu11"]]
    return run(`${TOOL}${args[0]}`, [...(args[1] as string[]), "-c", source, "-o", object], { cwd: dir }).then(() => object)
  }
  const objects: string[] = []
  for (let i = 0; i < sources.length; i += PARALLEL) objects.push(...(await Promise.all(sources.slice(i, i + PARALLEL).map((s, j) => compile(s, i + j)))))
  execFileSync(`${TOOL}g++`, [...cpu, ...objects, `-T${linker}`, "-specs=nosys.specs", "-specs=nano.specs", "-Wl,--gc-sections", "-static", "-o", "firmware.elf", "-Wl,--start-group", "-lc", "-lm", "-lstdc++", "-lsupc++", "-Wl,--end-group"], { cwd: dir })
  return readFileSync(join(dir, "firmware.elf"))
}

let work: string
let site: StSite
async function exportAndBuild(target: Stm32Target, files: SourceFile[]): Promise<{ exported: CubeIdeExport; elf: Buffer }> {
  const exported = await cubeIdeProject({ name: target, target, files, opt: "-O0", site })
  for (const e of exported.entries) {
    const path = join(work, "out", e.path)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, e.content)
  }
  return { exported, elf: await compileLikeCubeIde(join(work, "out", exported.name), exported, CORE[target]!) }
}

function program(boardId: string, elf: Buffer) {
  const { doc, place } = builder(GRID)
  const board = place(boardId, 0, 0)
  board.props = { ...board.props, firmware: "firmware.elf", firmwareData: elf.toString("base64") }
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  let clock = 0
  const run = (seconds: number, step = 30, each = (_ms: number) => {}) => {
    const end = clock + seconds * 1000
    while (clock < end) {
      clock = Math.min(end, clock + step)
      loop.advance(clock)
      each(clock)
    }
  }
  const part = (id: string) => partKey(board.id, id)
  return { loop, board, run, part, lit: (id: string) => loop.snapshot()!.parts[part(id)]?.on ?? false }
}

describe("STM32CubeIDE export", () => {
  beforeAll(() => {
    if (!existsSync(join(ST, "core", "Include"))) throw new Error(`${ST} has no core/Include — stage ST's sources with backend/worker/toolchain/stage-st.sh and point ST at them`)
    work = mkdtempSync(join(tmpdir(), "emul-cubeide-"))
    for (const [script, out] of [["st-sources", "site"], ["peripherals", "peripherals"]])
      execFileSync(process.execPath, [join(ROOT, "node_modules", "tsx", "dist", "cli.mjs"), "--tsconfig", "tsconfig.app.json", `scripts/${script}.ts`, ST, join(work, out!)], { cwd: ROOT })
    site = siteFrom(join(work, "site"))
  })

  describe("a board's code exported as an STM32CubeIDE project, built from the zip alone", () => {
    it("on the Open746I-C: 50 MHz from the crystal, LED1 lit, joystick C steps to LED2", async () => {
      const { elf } = await exportAndBuild("stm32f746ig", (await readCubeProject(cubeIdeFolder())).files)
      const b = program("open746i-c", elf)
      const leds = () => LEDS.map((l) => (b.lit(l) ? "●" : "○")).join("")
      b.run(0.2)
      expect(b.loop.snapshot()!.mcus[b.board.id]?.sysclk ?? 0, "SYSCLK").toBe(50e6)
      expect(leds(), "after boot").toBe("●○○○")
      b.loop.setParts({ [b.part("JOY_C")]: { pressed: true } })
      b.run(0.05)
      b.loop.setParts({})
      b.run(1.2)
      expect(leds(), "a second after C").toBe("○●○○")
    })

    it("on the Nucleo-L476RG: 4 MHz MSI (RM0351 §6.2.3), LD2 lit every 1002 ms (stm32l4xx_hal.c: HAL_Delay(500) waits 501 ticks)", async () => {
      const { elf } = await exportAndBuild("stm32l476rg", template("stm32l476rg"))
      const b = program("nucleo-l476rg", elf)
      const rises: number[] = []
      let last = false
      b.run(3.2, 1, (ms) => {
        const on = b.lit("LD2")
        if (on && !last) rises.push(ms)
        last = on
      })
      expect(b.loop.snapshot()!.mcus[b.board.id]?.sysclk ?? 0, "SYSCLK").toBe(4e6)
      expect(rises).toHaveLength(4)
      for (let k = 1; k < rises.length; k++) expect.soft(Math.abs(rises[k]! - rises[k - 1]! - 1002), `period ${k}, ms off 1002`).toBeLessThanOrEqual(1)
    })
  })

  describe("ST's files the site serves, from which an export and the debugger are made", () => {
    const spec = (target: Stm32Target) => JSON.parse(readFileSync(join(TARGETS, target, "target.json"), "utf8")) as { family: string; defines: string[] }
    const deviceHeader = (target: Stm32Target) => {
      const { family, defines } = spec(target)
      const chooser = readFileSync(join(ST, family, "cmsis", "Include", `stm32${family}xx.h`), "utf8")
      return [...chooser.matchAll(/defined\((STM32\w+)\)\s+#include "(\w+\.h)"/g)].find((m) => defines.includes(`-D${m[1]}`))![2]!
    }
    const exportOf = async (target: Stm32Target) => {
      const { name, entries } = await cubeIdeProject({ name: target, target, files: template(target), opt: "-O0", site })
      return new Map(entries.map((e) => [e.path.slice(name.length + 1), typeof e.content === "string" ? e.content : new TextDecoder().decode(e.content)]))
    }

    it.each(STM32)("%s: the device header ST's family header includes for the chip, and its registers for the debugger", async (target) => {
      const header = deviceHeader(target)
      expect.soft([...(await exportOf(target)).keys()], "the export").toContain(`Drivers/CMSIS/Device/ST/STM32${spec(target).family.toUpperCase()}xx/Include/${header}`)
      const map = join(work, "peripherals", `${target}.json`)
      expect.soft(existsSync(map) && (JSON.parse(readFileSync(map, "utf8")) as PeripheralMap).source, "the register map is made of").toContain(header)
    })

    it.each(["stm32f429zi", "stm32f746ig", "stm32l476rg"] as const)("%s: ST's licences where STM32CubeMX puts them", async (target) => {
      const files = await exportOf(target)
      const family = `STM32${spec(target).family.toUpperCase()}xx`
      expect.soft(files.get("Drivers/CMSIS/LICENSE.txt"), "CMSIS core").toContain("Apache License")
      expect.soft(files.get(`Drivers/CMSIS/Device/ST/${family}/LICENSE.txt`), "device files").toContain("Apache License")
      expect.soft(files.get(`Drivers/${family}_HAL_Driver/LICENSE.txt`), "HAL").toContain("Redistribution and use in source and binary forms")
    })
  })
})
