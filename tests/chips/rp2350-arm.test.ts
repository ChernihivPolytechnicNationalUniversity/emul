import { readFileSync } from "node:fs"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import { disassemble } from "@/debug/disasm"
import { Rp2350 } from "@/mcu/rp2350/mcu"
import { ARM_DATA, armImage, armProgram } from "../lib/m33"
import { debugSession } from "../lib/debug-session"
import { drivePin, edgesOf, run } from "../lib/rp2350"

const BOOT_ROM = "the program jumped to"
const ARCHSEL = 0x40120158

function loaded(name: string) {
  const m = new Rp2350()
  m.load(armProgram(name), name)
  let text = ""
  m.uarts[0].onByte = (b) => {
    text += String.fromCharCode(b)
  }
  return { m, text: () => text }
}
describe("rp2350 arm cores", () => {
  it("blink GP25 every 250 ms from a UF2 file for the Arm cores (pico-examples, blink.c)", () => {
    const { m } = loaded("blink.uf2")
    const edges = edgesOf(m, 25)
    m.runUntil(1.2)
    expect(edges.slice(-4).map((e) => e.level)).toEqual([false, true, false, true])
    edges.slice(-3).forEach((e, n) => expect(e.at - edges.slice(-4)[n].at).toBeCloseTo(0.25, 5))
    expect([m.systemHz, m.problem, m.halted]).toEqual([150e6, null, null])
  })

  it("blink it every 500 ms under Embassy, a Rust program of its own start-up code (embassy, rp235x blinky.rs)", () => {
    const { m } = loaded("embassy.bin")
    const edges = edgesOf(m, 25)
    m.runUntil(2.2)
    const gaps = edges.slice(2).map((e, n) => e.at - edges[n + 1].at)
    expect(gaps).toHaveLength(4)
    for (const gap of gaps) expect(gap).toBeCloseTo(0.5, 4)
  })

  it("start the second core through the FIFO and hear from it (pico-examples, hello_multicore)", () => {
    const m = new Rp2350()
    m.load(new Uint8Array(gunzipSync(Buffer.from(armProgram("hello_multicore.elf.gz")))).buffer, "hello_multicore.elf")
    let text = ""
    m.uarts[0].onByte = (b) => (text += String.fromCharCode(b))
    m.runUntil(0.03)
    expect(text).toContain("Hello, multicore!\r\n")
    expect(text).toContain("It's all gone well on core 0!")
    expect(text).toContain("Its all gone well on core 1!")
  })

  it("take a pin's interrupt through the NVIC and print with the double-precision coprocessor's library in (hello_gpio_irq.c)", () => {
    const { m, text } = loaded("hello_gpio_irq.bin")
    drivePin(m, 2, false)
    m.runUntil(0.02)
    drivePin(m, 2, true, 0.021)
    drivePin(m, 2, false, 0.03)
    m.runUntil(0.04)
    expect(text()).toBe("Hello GPIO IRQ\r\nGPIO 2 EDGE_RISE\r\nGPIO 2 EDGE_FALL\r\n")
  })

  it("say what stopped a core: a fault with no handler, or a jump into the boot ROM", () => {
    const stopped = (code: number[], handlers?: Record<number, number>) => {
      const m = new Rp2350()
      m.load(armImage(code, handlers), "program.bin")
      m.runUntil(0.006)
      return m.sockets.map((c) => ("lockup" in c && c.lockup && "detail" in c.lockup ? c.lockup.detail : null))
    }
    const [loadFromNowhere, breakpoint] = [[0x2060, 0x0600, 0x6800, 0xe7fe], [0xbe00]]
    expect.soft(stopped(loadFromNowhere, { 3: 0x10000205 })[0]).toMatch(/read32 at 0x60000000: unmapped, and no handler/)
    expect.soft(stopped(breakpoint)).toEqual([expect.stringMatching(/breakpoint instruction/), null])
    expect.soft(stopped([0x2001, 0x4700])[0]).toContain(BOOT_ROM)
  })

  it("end a step of a core that has stopped for good where it stands", () => {
    const stepped = (code: number[], handlers?: Record<number, number>) => {
      const m = new Rp2350()
      m.load(armImage(code, handlers), "program.bin")
      m.runUntil(0.006)
      for (const until of [0.007, 0.008]) {
        m.debug({ op: "step", step: { kind: "instruction" } })
        m.runUntil(until)
      }
      return m.debugStop
    }
    expect.soft(stepped([0xbe00])).toMatchObject({ reason: "bkpt", core: 0, pc: 0x10000200 })
    expect.soft(stepped([0x2060, 0x0600, 0x6800, 0xe7fe], { 3: 0x10000205 })).toMatchObject({ reason: "exception", core: 0, detail: expect.stringMatching(/read32 at 0x60000000/) })
  })

  it("sleep to SysTick, on the processor's clock and on the 1 µs tick of TICKS (RP2350 datasheet, 8.5 and 3.7.5)", () => {
    const wakes = (control: number, reload: number) => {
      const m = new Rp2350()
      const code = [
        0x4807, 0x4908, 0x6001, 0x2101, 0x3804, 0x6001,
        0x4806, 0x4907, 0x6041, 0x2100, 0x6081, 0x2100 | control, 0x6001,
        0xbf30, 0xe7fd,
        0x0000, ...[0x40108004, 11, 0xe000e010, reload].flatMap((w) => [w & 0xffff, w >>> 16]),
      ]
      const handler = 0x200 + 2 * code.length
      m.load(armImage([...code, 0x4a02, 0x6813, 0x3301, 0x6013, 0x4770, 0, 0, 0x2000], { 15: 0x10000001 + handler }), "tick.bin")
      const at = { from: 0.01, to: 0.03 }
      m.runUntil(at.from)
      const before = m.read(0x20000000, 4)
      m.runUntil(at.to)
      return (m.read(0x20000000, 4) - before) / (at.to - at.from)
    }
    expect(wakes(3, 999)).toBeCloseTo(1000, -2)
    expect(wakes(7, 10_999)).toBeCloseTo(1000, -2)
  })

  it("are what ARCHSEL shows for a program of theirs, and Hazard3 for one of its own (RP2350 datasheet, 3.9)", () => {
    const { m } = loaded("blink.uf2")
    m.runUntil(0.01)
    expect([m.read(ARCHSEL, 4), m.read(ARCHSEL + 4, 4)]).toEqual([0, 0])
    m.load(new Uint8Array(readFileSync(join(ARM_DATA, "../pico2/blink.bin"))).buffer, "blink.bin")
    m.runUntil(0.01)
    expect([m.read(ARCHSEL, 4), m.read(ARCHSEL + 4, 4), m.arm(0)]).toEqual([3, 3, null])
  })

  it("are shown in their own instructions, Armv8-M's and the coprocessors' among them (Armv8-M ARM)", () => {
    const code = armProgram("m33_checks.elf")
    const m = new Rp2350()
    m.load(code, "m33_checks.elf")
    const at = (name: string) => m.firmware!.symbols.find((s) => s.name === name)!.value & ~1
    const text = (name: string) => {
      const read = (addr: number, size: number) => m.inspect({ ranges: [{ addr, size }] }).memory[0].bytes
      const lines = disassemble({ read, symbols: [], mapping: [], lines: null, chip: "RP2350A" }, at(name), at(name) + 8)
      return lines.flatMap((l) => (l.kind === "insn" ? [`${l.mnemonic} ${l.operands}`.trim()] : []))
    }
    expect.soft(text("exclusive_pair").slice(0, 2)).toEqual(["ldaex r2, [r1]", "stlex r3, r0, [r1]"])
    expect.soft(text("limit_registers")[0]).toBe("msr msplim, r0")
    expect.soft(text("gpioc_words")[0]).toBe("mcr p0, #0, r0, c0, c0, #0")
  })

  it("are stopped, stepped and looked into by the debugger on either core", async () => {
    const image = new Uint8Array(gunzipSync(Buffer.from(armProgram("hello_multicore.elf.gz"))))
    const { m, debug, stop } = debugSession(image, "hello_multicore.elf", "core1_entry")
    const first = await stop()
    expect(first.stop).toMatchObject({ reason: "breakpoint", breakpoint: "core1_entry", core: 1 })
    expect(first.frames[0].name).toBe("core1_entry")
    expect(first.regs).toMatchObject({ arch: "arm", pc: m.sockets[1].pc })
    const { time } = m
    run(m, 0.01)
    expect(m.time).toBe(time)
    debug.step("U1", { kind: "over" })
    const next = await stop()
    expect(next.stop).toMatchObject({ reason: "step", core: 1 })
    expect(next.frames[0].line).toBeGreaterThan(first.frames[0].line)
    debug.step("U1", { kind: "over" })
    m.reset()
    expect((await stop()).stop).toMatchObject({ reason: "reset" })
  })
})
