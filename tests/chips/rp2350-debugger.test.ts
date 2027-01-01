import { readFileSync } from "node:fs"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, onTestFinished, vi } from "vitest"
import { DebugPanel } from "@/components/debug/DebugPanel"
import { assignment, registerAssignment } from "@/debug/assign"
import { symbolize } from "@/debug/disasm"
import { evaluateExpression } from "@/debug/eval"
import { DebugInfo } from "@/debug/info"
import { MemorySnapshot } from "@/debug/memory"
import { loadPeripheralMap } from "@/debug/peripherals"
import { boardFromObject, DebugController, provideAnalysis } from "@/debug/session"
import { unwind } from "@/debug/unwind"
import { Pending, show } from "@/debug/values"
import { parseFirmware } from "@/mcu/elf"
import { trapName } from "@/mcu/riscv/registers"
import { Rp2350 } from "@/mcu/rp2350/mcu"
import { drivePin, idleChip, IO, run, SIO, word } from "../lib/rp2350"

provideAnalysis({ parseFirmware, MemorySnapshot, DebugInfo, unwind, evaluateExpression, Pending, show, assignment, registerAssignment })

/** An example of the maker's under the debugger as the page drives it, stopped at a function. */
function session(program: string, at: string) {
  const image = gunzipSync(readFileSync(join(import.meta.dirname, "../data/pico2", `${program}.elf.gz`)))
  const m = new Rp2350()
  m.load(new Uint8Array(image).buffer, `${program}.elf`)
  const debug = new DebugController({ setRunning: () => {}, reveal: () => {} })
  debug.attach({ command: (_, cmd) => m.debug(cmd), inspect: (_, req) => Promise.resolve(m.inspect(req)), resetCore: () => m.reset() })
  const breakpoints = [{ id: at, kind: "function" as const, name: at, enabled: true }]
  debug.sync([boardFromObject({ id: "U1", props: { firmware: `${program}.elf`, firmwareData: image.toString("base64") }, debug: { breakpoints } }, "RP2350A")])
  /** Runs to the next stop and gives the page's view of it. */
  const stop = async () => {
    debug.onRunning(true)
    run(m, 1)
    expect(m.debugStop).not.toBeNull()
    debug.onStop([{ object: "U1", stop: m.debugStop! }])
    await expect.poll(() => debug.view("U1").regs).not.toBeNull()
    return debug.view("U1")
  }
  return { m, debug, stop }
}

describe("rp2350 debugger", () => {
  it("stops both cores at a breakpoint of core 1 and steps that core", async () => {
    const { m, debug, stop } = session("hello_multicore", "core1_entry")
    const first = await stop()
    expect(first.stop).toMatchObject({ reason: "breakpoint", breakpoint: "core1_entry", core: 1 })
    expect(first.frames.map((f) => f.name)).toEqual(["core1_entry"])
    const { time } = m
    run(m, 0.01)
    expect(m.time).toBe(time)
    debug.step("U1", { kind: "over" })
    const next = await stop()
    expect(next.stop).toMatchObject({ reason: "step", core: 1 })
    expect(next.frames[0].line).toBeGreaterThan(first.frames[0].line)
  })

  it("walks from a pin's handler to the code it interrupted, and steps out to it (RP2350 datasheet, §3.8.6.1)", async () => {
    const { m, debug, stop } = session("hello_gpio_irq", "gpio_callback")
    drivePin(m, 2, false)
    run(m, 0.1)
    drivePin(m, 2, true, m.time + 1e-4)
    const view = await stop()
    const names = view.frames.map((f) => f.name)
    expect([names[0], names[1], names.at(-2), names.at(-1)]).toEqual(["gpio_callback", "gpio_default_irq_handler", "isr_riscv_machine_external_irq", "main"])
    expect(view.frames.at(-1)!.interruptedBy).toBe("External interrupt")
    debug.stepOut("U1")
    expect((await stop()).frames[0].name).toBe("gpio_default_irq_handler")
    debug.stepOut("U1")
    const out = await stop()
    expect(out.frames.map((f) => f.name)).toEqual(["main"])
    expect(out.regs!.sp).toBe(view.frames.at(-1)!.regs.r[2])
  })

  it("names addresses and registers by the chip's own blocks (RP2350 datasheet, tables 13 and 14, §9.11.1)", async () => {
    expect([0x40028004, 0x400287b7, 0x50110000, 0xd0000004].map((at) => symbolize([], at, undefined, "RP2350A"))).toEqual(["<IO_BANK0>", "<IO_BANK0>", "<USB>", "<SIO>"])
    const map = (await loadPeripheralMap("RP2350A"))!
    const bank = map.peripherals.find((p) => p.name === "IO_BANK0")!
    expect(bank.base).toBe(0x40028000)
    const ctrl = map.types[bank.type].registers.find((r) => r.name === "GPIO25_CTRL")!
    expect(ctrl).toMatchObject({ offset: 0xcc, access: "rw" })
    expect(ctrl.fields).toContainEqual({ name: "FUNCSEL", pos: 0, width: 5 })
  })

  it("reads registers for the page without the effects of a read, such as taking a spinlock (§3.1.4)", () => {
    const m = idleChip()
    const look = (addr: number) => new DataView(m.inspect({ ranges: [{ addr, size: 4 }] }).memory[0].bytes.buffer).getUint32(0, true)
    expect([look(SIO + 0x104), look(SIO + 0x104), look(IO + 4)]).toEqual([2, 2, 0x1f])
    expect([word(m, SIO + 0x104), look(SIO + 0x104)]).toEqual([2, 0])
  })

  it("speaks of RISC-V's exceptions on the breakpoints tab (RISC-V privileged architecture, mcause)", () => {
    expect([2, 5, 7, 0x8000000b].map(trapName)).toEqual(["Illegal instruction", "Load access fault", "Store access fault", "External interrupt"])
    vi.stubGlobal("window", { innerHeight: 900 })
    onTestFinished(() => void vi.unstubAllGlobals())
    const { debug } = session("hello_multicore", "main")
    const nothing = () => {}
    const page = (chip: string) =>
      renderToStaticMarkup(
        React.createElement(DebugPanel, { debug, boardId: "U1", chip, view: debug.view("U1"), info: null, tab: "breakpoints", onTab: nothing, output: null, watches: [], onWatches: nothing, breakpoints: [], onBreakpoints: nothing, catchFaults: true, onCatchFaults: nothing, onReveal: nothing, memoryAt: null, onMemory: nothing, onClose: nothing }),
      )
    expect(page("RP2350A")).toContain("illegal instruction, access fault")
    expect(page("RP2350A")).not.toMatch(/HardFault|HAL_/)
    expect(page("STM32F429ZI")).toContain("HardFault")
  })
})
