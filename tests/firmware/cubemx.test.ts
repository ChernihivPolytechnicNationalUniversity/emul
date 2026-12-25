import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import type { SourceFile } from "emul-shared/source"
import { cubeBench, readCubeProject, type CubeProject } from "@/project/cubemx"
import { template } from "@/project/template"
import { GRID } from "@/schematic/geometry"
import { partKey, type Schematic } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { battery, cubeIdeFolder, entry } from "../lib/cubemx"

const ST = process.env.ST ?? join(homedir(), "tools", "st")
const TOOL = process.env.TOOL ?? join(homedir(), "tools", "arm-gnu-toolchain-14.2.rel1-x86_64-arm-none-eabi", "bin", "arm-none-eabi-")
process.env.ST_ROOT = ST
process.env.ARM_GCC = TOOL
const { build } = await import("../../backend/worker/src/build")

const LEDS = ["LED1", "LED2", "LED3", "LED4"]

async function buildFor(files: SourceFile[]) {
  if (!existsSync(join(ST, "core", "Include"))) throw new Error(`${ST} has no core/Include — stage ST's sources with backend/worker/toolchain/stage-st.sh and point ST at them`)
  const out = await build("stm32f746ig", files, { opt: "-O0" })
  if (!out.ok) throw new Error(`${out.error}\n${out.log.slice(-3000)}`)
  return out.elf!
}

async function bench(project: CubeProject, elf: Buffer) {
  const { doc, board } = await cubeBench({ ...project, target: "stm32f746ig" }, GRID)
  board.props = { ...board.props, firmware: "firmware.elf", firmwareData: elf.toString("base64") }
  const loop = new SimLoop()
  let clock = 0
  const run = (seconds: number) => {
    const end = clock + seconds * 1000
    while (clock < end) {
      clock = Math.min(end, clock + 30)
      loop.advance(clock)
    }
  }
  const start = (d: Schematic) => {
    loop.setDoc(d)
    loop.setParts(d.parts)
    loop.setRunning(true)
    loop.advance(clock)
  }
  const leds = () => LEDS.map((l) => (loop.snapshot()!.parts[partKey(board.id, l)]?.on ? "●" : "○")).join("")
  const press = (part: string) => {
    loop.setParts({ [partKey(board.id, part)]: { pressed: true } })
    run(0.05)
    loop.setParts({})
  }
  start(doc)
  return { loop, board, run, leds, press }
}

describe("a CubeIDE project opened in the editor, built by the build service, on the Open746I-C", () => {
  let project: CubeProject
  let elf: Buffer
  beforeAll(async () => {
    project = await readCubeProject(cubeIdeFolder())
    elf = await buildFor(project.files)
  })

  it("builds with its own startup file in place of the service's", () => {
    expect(project.files.some((f) => f.path === "Core/Startup/startup_stm32f746igtx.s")).toBe(true)
    expect(elf.length).toBeGreaterThan(0)
  })

  it("boots from the 8 MHz crystal to 50 MHz and runs the light on the joystick", async () => {
    const b = await bench(project, elf)
    b.run(0.2)
    const mcu = b.loop.snapshot()!.mcus[b.board.id]
    expect(mcu?.halted, "halted").toBeFalsy()
    expect(mcu?.sysclk ?? 0, "SYSCLK").toBe(50e6)
    expect(b.leds(), "after boot").toBe("●○○○")
    b.press("JOY_C")
    b.run(1.2)
    expect(b.leds(), "a second after C").toBe("○●○○")
  })

  it("links against the flash script when the RAM one comes along", async () => {
    const ram = { path: "STM32F746IGTX_RAM.ld", content: battery("STM32F746IGTX_FLASH.ld").replace(/>\s*ROM/g, ">RAM") }
    const withRam = await buildFor([ram, ...project.files])
    const b = await bench(project, withRam)
    b.run(0.2)
    expect(b.leds(), "after boot").toBe("●○○○")
  })
})

it("imports the Nucleo-L476RG starter, builds with its HAL configuration and blinks LD2", async () => {
  const files = template("stm32l476rg").map((f) => entry(f.path, f.content))
  const project = await readCubeProject([
    ...files,
    entry("blink.ioc", "Mcu.UserName=STM32L476RGTx"),
    entry("Core/Inc/stm32l4xx_hal_conf.h", battery("stm32l4xx_hal_conf.h", "stm32l476rg")),
  ])
  expect(project.target).toBe("stm32l476rg")
  const out = await build("stm32l476rg", project.files)
  if (!out.ok) throw new Error(`${out.error}\n${out.log.slice(-3000)}`)
  expect(out.log).toContain("HAL from source")
  const { doc, board } = cubeBench({ ...project, target: "stm32l476rg" }, GRID)
  expect(board.def).toBe("nucleo-l476rg")
  board.props = { ...board.props, firmware: "blink.elf", firmwareData: out.elf!.toString("base64") }
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  const led = () => loop.snapshot()!.parts[partKey(board.id, "LD2")]?.on
  for (let t = 0; t <= 200; t += 5) loop.advance(t)
  expect(led()).toBe(true)
  for (let t = 205; t <= 700; t += 5) loop.advance(t)
  expect(led()).toBe(false)
}, 120_000)
