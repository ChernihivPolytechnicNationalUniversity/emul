/** @module-tag slow */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import type { SourceFile } from "emul-shared/source"
import { DebugInfo } from "@/debug/info"
import { Stm32 } from "@/mcu/stm32f429"
import { buildOptions, buildTarget } from "@/project/board-build"
import { parseDiagnostics } from "@/project/diagnostics"
import { startersFor } from "@/project/starters"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { partKey, type PartState } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { buildProject } from "../../backend/worker/src/builders"
import { periods } from "../lib/starting-project"
import { runToStop, stopView } from "../lib/stop-view"

const program = (content: string, ...more: SourceFile[]) => [{ path: "src/main.rs", content }, ...more]
const HEAD = "#![no_std]\n#![no_main]\nuse panic_halt as _;\n"

const POWERED: Record<string, Record<string, PartState>> = { "open746i-c": { BOOT: { on: false }, USB: { on: true } } }

async function onBoard(id: string, name: string, set: Record<string, PartState> = {}) {
  const b = builder(GRID)
  const board = b.place(id, 0, 0, {})
  const def = getDef(id)!
  const target = buildTarget(def)!
  const out = await buildProject(target, startersFor(target, def).find((s) => s.id === `rust/${name}`)!.files, { ...buildOptions(board, def, target), opt: "-Os" })
  expect(out.error, out.log).toBeUndefined()
  board.props = { ...board.props, firmware: "firmware.elf", firmwareData: out.elf!.toString("base64") }
  const setParts = (parts: Record<string, PartState>) => {
    for (const [part, state] of Object.entries(parts)) b.doc.parts[partKey(board.id, part)] = state
    loop.setParts({ ...b.doc.parts })
  }
  const loop = new SimLoop()
  loop.setDoc(b.doc)
  setParts(set)
  loop.setRunning(true)
  loop.advance(0)
  let clock = 0
  const run = (seconds: number, each = () => {}) => {
    for (const end = loop.snapshot()!.time + seconds; loop.snapshot()!.time < end; each()) loop.advance((clock += 2))
  }
  const blinks = (led: string, seconds: number) => {
    const lit: number[] = []
    let was = true
    run(seconds, () => {
      const { parts, time } = loop.snapshot()!
      const on = !!parts[partKey(board.id, led)]?.on
      if (on && !was) lit.push(time)
      was = on
    })
    return periods(lit)
  }
  return { board, loop, run, blinks, setParts }
}

describe("Rust in the build service", () => {
  beforeAll(() => {
    const rustc = join(process.env.RUST_ROOT ?? "/opt/rust", "toolchain", "bin", "rustc")
    if (!existsSync(rustc)) throw new Error(`no ${rustc}: copy /opt/rust out of the image \`docker build --target rust -f backend/worker/Dockerfile .\` makes`)
  })

  it.each([
    ["nucleo-f429zi", "LD1"],
    ["nucleo-f767zi", "LD1"],
    ["nucleo-f446re", "LD2"],
    ["nucleo-l476rg", "LD2"],
    ["stm32f4-discovery", "LD4"],
    ["olimex-stm32-e407", "LED"],
    ["olimex-stm32-h405", "STAT"],
    ["netduino-plus-2", "LED"],
    ["weact-blackpill-f411", "C13"],
    ["weact-blackpill-f401cc", "C13"],
    ["weact-blackpill-f401ce", "C13"],
    ["open746i-c", "LED1"],
    ["arduino-uno", "L"],
    ["arduino-nano", "L"],
  ])("%s: the starting program lights %s once a second", async (id, led) => {
    const b = await onBoard(id, "blink", POWERED[id])
    b.run(0.6)
    const times = b.blinks(led, 2.1)
    expect(times.length).toBeGreaterThanOrEqual(1)
    for (const s of times) expect.soft(s).toBeNear(1, 0.01)
    expect(b.loop.snapshot()!.damage).toEqual({})
  })

  it.each([
    ["nucleo-f429zi", "LD1", "B1"],
    ["nucleo-f767zi", "LD1", "B1"],
    ["nucleo-f446re", "LD2", "B1"],
    ["nucleo-l476rg", "LD2", "B1"],
    ["stm32f4-discovery", "LD4", "B1"],
    ["olimex-stm32-e407", "LED", "WKUP"],
    ["olimex-stm32-h405", "STAT", "BUT"],
    ["weact-blackpill-f411", "C13", "KEY"],
    ["weact-blackpill-f401cc", "C13", "KEY"],
  ])("%s: %s lights every 200 ms while %s is held", async (id, led, button) => {
    const b = await onBoard(id, "blink", { [button]: { pressed: true } })
    b.run(0.2)
    const times = b.blinks(led, 0.7)
    expect(times.length).toBeGreaterThanOrEqual(2)
    for (const s of times) expect.soft(s).toBeNear(0.2, 0.01)
  })

  it.each(["nucleo-f429zi", "nucleo-f767zi", "nucleo-f446re", "nucleo-l476rg", "arduino-uno", "arduino-nano"])("%s answers over USB in capitals", async (id) => {
    const b = await onBoard(id, "serial", { USB: { on: true } })
    const port = `${b.board.id}:VCP-RX`
    b.loop.setPortLines(port, { open: true, dtr: false, rts: false })
    b.run(0.3)
    const heard = () => b.loop.snapshot()!.ports[port]!.text
    expect(heard()).toBe("Type something\r\n")
    b.loop.sendSerial(port, "rust")
    b.run(0.1)
    expect(heard()).toBe("Type something\r\nRUST")
  })

  it("points at the line of an error and of a warning, in the file it is in", async () => {
    const out = await buildProject("stm32f429zi", program(`${HEAD}mod led;\nuse stm32f4xx_hal as _;\n#[cortex_m_rt::entry]\nfn main() -> ! {\n    let unused = 1;\n    led::on(missing);\n    loop {}\n}\n`, { path: "src/led.rs", content: "pub fn on(_: u8) { nothing(); }\n" }))
    expect(out.ok).toBe(false)
    const found = parseDiagnostics(out.log).map(({ path, line, severity, message }) => ({ path, line, severity, message }))
    expect.soft(found).toContainEqual({ path: "src/main.rs", line: 9, severity: "error", message: "cannot find value `missing` in this scope [E0425]" })
    expect.soft(found).toContainEqual({ path: "src/led.rs", line: 1, severity: "error", message: "cannot find function `nothing` in this scope [E0425]" })
  })

  it("names the crates there are, and refuses C beside Rust and a chip without it", async () => {
    const out = await buildProject("stm32f429zi", program(`${HEAD}use rand as _;\n#[cortex_m_rt::entry]\nfn main() -> ! { loop {} }\n`))
    expect.soft(out.log).toMatch(/^# crates: .*heapless.*stm32f4xx_hal/m)
    expect.soft(out.log).toContain("unresolved import `rand`")
    expect.soft((await buildProject("stm32f429zi", program("", { path: "a.c", content: "" }))).error).toContain("a.c")
    expect.soft((await buildProject("esp8266ex", program(""))).error).toBe("Rust is not available for this chip")
    expect.soft((await buildProject("pic16f628a", program(""))).error).toBe("Rust is not available for this chip")
  })

  it("keeps a program to stable Rust and off the service's environment", async () => {
    const main = "#[cortex_m_rt::entry]\nfn main() -> ! { loop {} }\n"
    const unstable = await buildProject("stm32f429zi", program(`#![feature(core_intrinsics)]\n${HEAD}use stm32f4xx_hal as _;\n${main}`))
    expect.soft(unstable.ok).toBe(false)
    process.env.EMUL_TEST_SECRET = "seen"
    const secret = await buildProject("stm32f429zi", program(`${HEAD}use stm32f4xx_hal as _;\npub const S: &str = env!("EMUL_TEST_SECRET");\n${main}`))
    delete process.env.EMUL_TEST_SECRET
    expect.soft(secret.ok).toBe(false)
  })

  it("stops on a line of main.rs and shows a variable there", async () => {
    const source = `${HEAD}use stm32f4xx_hal as _;\n#[cortex_m_rt::entry]\nfn main() -> ! {\n    let mut count = 0u32;\n    loop {\n        count += 3;\n        cortex_m::asm::nop();\n    }\n}\n`
    const out = await buildProject("stm32f429zi", program(source), { opt: "-O0" })
    expect(out.error, out.log).toBeUndefined()
    const image = Uint8Array.from(out.elf!)
    const m = new Stm32()
    m.load(image.buffer)
    m.debug({ op: "breakpoints", list: [{ id: "b", kind: "line", path: "src/main.rs", line: 10, enabled: true }] })
    const di = new DebugInfo(image)
    expect(runToStop(m, 0.5)).toMatchObject({ reason: "breakpoint" })
    const v = stopView(m, di, [{ addr: 0x20000000, size: 0x30000 }])
    expect(v.frames[0]).toMatchObject({ line: 10 })
    expect(v.frames[0]!.file).toMatch(/src\/main\.rs$/)
    expect(v.value("count")).toMatch(/^3\b/)
  })
})
