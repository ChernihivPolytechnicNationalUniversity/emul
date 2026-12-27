/** @module-tag slow */
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import type { SourceFile } from "emul-shared/source"
import { cubeBench, readCubeProject, type CubeProject } from "@/project/cubemx"
import { GRID } from "@/schematic/geometry"
import { partKey, type Schematic } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { battery, cubeIdeFolder, nucleoL476Folder } from "../lib/cubemx"
import { nucleoL476 } from "../lib/nucleo-l476rg"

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

it("a CubeIDE project for the Nucleo-L476RG that leaves _lseek out of its syscalls.c links as in CubeIDE (--specs=nosys.specs) and counts B1 on the ST-LINK's port at 80 MHz", async () => {
  const project = await readCubeProject(nucleoL476Folder())
  expect(project).toMatchObject({ mcu: "STM32L476RGTx", target: "stm32l476rg", notBuilt: ["Core/Src/main-ex2.c"], vendorFiles: 2, refused: [] })
  const out = await build("stm32l476rg", project.files, { opt: "-O0" })
  if (!out.ok) throw new Error(`${out.error}\n${out.log.slice(-3000)}`)
  expect(out.log, "its own stm32l4xx_hal_conf.h").toContain("HAL from source")
  const { doc, board } = await cubeBench({ ...project, target: "stm32l476rg" }, GRID)
  expect(board.def).toBe("nucleo-l476rg")
  const b = nucleoL476(doc, board, out.elf!)
  b.run(0.1)
  expect.soft(b.mcu().sysclk, "SYSCLK").toBe(80e6)
  b.press()
  expect.soft(b.lit("LD2"), "LD2 after a press").toBe(true)
  b.press()
  expect.soft(b.lit("LD2"), "LD2 after two").toBe(false)
  expect.soft(b.lines()).toEqual(["press 1", "press 2", ""])
})

it("a CubeIDE project builds as in CubeIDE: float printf on (-u _printf_float), a _sbrk of its own, a library included as \"nucleo/board.h\"", async () => {
  const main = `#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include "nucleo/board.h"

static char heap[4096];

void *_sbrk(ptrdiff_t incr)
{
  static ptrdiff_t used;
  if (used + incr > (ptrdiff_t)sizeof heap)
    return (void *)-1;
  used += incr;
  return heap + used - incr;
}

int main(void)
{
  HAL_Init();
  Clock_80MHz();
  Console_Init();
  printf("%.2f V\\r\\n", 3.3 * 2866 / 4095);
  char *block = malloc(16);
  printf("%s heap\\r\\n", block >= heap && block < heap + sizeof heap ? "own" : "other");
  while (1)
  {
  }
}
`
  const project = await readCubeProject(nucleoL476Folder("Volts", main).filter((f) => !f.path.endsWith("/syscalls.c")))
  const out = await build("stm32l476rg", project.files, { opt: "-O0" })
  if (!out.ok) throw new Error(`${out.error}\n${out.log.slice(-3000)}`)
  const { doc, board } = await cubeBench({ ...project, target: "stm32l476rg" }, GRID)
  const b = nucleoL476(doc, board, out.elf!)
  b.run(0.1)
  expect(b.lines(), "3.3 V x 2866 / 4095, then where malloc's block lies").toEqual(["2.31 V", "own heap", ""])
})
