/** @module-tag needs-avr */
/**
 * The whole debugger on the ATmega328P, as the UI drives it: line breakpoints from avr-gcc's
 * DWARF, the stack unwound by its call frame information, expressions over the data space
 * (0x800000 in the debugger's addresses) and flash, values set at a stop. The program is
 * firmware/avr/debug/debug.c at -O0 and -Os (`pnpm firmware-avr`).
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { assert, beforeEach, describe, expect, it } from "vitest"
import { ATMEGA328P } from "@/mcu/avr/chip"
import { createAvr } from "@/mcu/avr/parts"
import { assignment, registerAssignment } from "@/debug/assign"
import { evaluateExpression } from "@/debug/eval"
import { DebugInfo } from "@/debug/info"
import type { BreakpointSpec, DebugStop, DebugWrite } from "@/debug/protocol"
import type { StackFrame } from "@/debug/unwind"
import { Pending } from "@/debug/values"
import { FIRMWARE, buffer } from "../lib/firmware"
import { runToStop, stopView } from "../lib/stop-view"

const BUILD = join(FIRMWARE, "avr", "build")
const SRC = "debug/debug.c"

type Spot = { kind: "line"; line: number } | { kind: "function"; name: string }
const bp = (s: Spot, id: string): BreakpointSpec => (s.kind === "line" ? { id, kind: "line", path: SRC, line: s.line, enabled: true } : { id, kind: "function", name: s.name, enabled: true })
const names = (frames: StackFrame[]) => frames.map((f) => f.name).join(" ← ")

const RAM = [{ addr: 0x800000, size: 0x900 }]

describe.each(["O0", "Os"])("the AVR debugger's test program at -%s", (opt) => {
  const image = readFileSync(join(BUILD, `debug-${opt}.elf`))
  const di = new DebugInfo(new Uint8Array(image))
  let m: ReturnType<typeof createAvr>
  const run = (seconds: number) => runToStop(m, seconds)
  const at = () => {
    const l = di.lines.lineAt(m.cpu.pc * 2)
    return l ? `${l.path.split("/").pop()}:${l.line}` : `0x${(m.cpu.pc * 2).toString(16)}`
  }
  let view: ReturnType<typeof stopView>
  let s: DebugStop | null = null
  const runTo = (spot: Spot) => {
    m.debug({ op: "breakpoints", list: [bp(spot, "here")] })
    m.debug({ op: "resume" })
    s = run(1)
    view = stopView(m, di, RAM)
    return s
  }
  const set = (expr: string, text: string, frame = 0): string | null => {
    for (let round = 0; round < 4; round++) {
      const f = view.frames[frame]
      const env = { info: di, mem: view.mem, frame: f }
      const scope = { locals: f?.level ? di.variablesOf(f.level) : [] }
      let writes: DebugWrite[]
      try {
        writes = /^(r\d+|sp|pc|sreg)$/i.test(expr) ? registerAssignment(env, scope, expr, text) : assignment(env, scope, evaluateExpression(env, scope, expr), text)
      } catch (e) {
        if (!(e instanceof Pending)) return (e as Error).message
        for (const c of m.inspect({ ranges: view.mem.takeMisses() }).memory) view.mem.add(c)
        continue
      }
      const errors = m.inspect({ write: writes }).writeErrors ?? []
      view = stopView(m, di, RAM)
      return errors.length ? errors.join("; ") : null
    }
    return "memory not read"
  }

  it("reads the image as the AVR's: DWARF lines for debug.c, a frame table", () => {
    expect(di.arch.id).toBe("avr")
    expect(di.lines.resolve(SRC, 92)?.addrs.length).toBeGreaterThan(0)
  })

  /** Every test has a part of its own, stopped at the top of the loop. */
  beforeEach(() => {
    m = createAvr(ATMEGA328P)
    m.fuses = { low: 0xff, high: 0xd9, extended: 0xfd, lock: 0xff }
    m.setClockFeed({ hz: 16e6, kind: "crystal" })
    m.load(buffer(image), `debug-${opt}.elf`)
    s = runTo({ kind: "line", line: 92 })
  })

  it("stops at the top of the loop", () => {
    expect(s?.reason).toBe("breakpoint")
    expect(at()).toBe("debug.c:92")
    expect(view.regs.arch).toBe("avr")
    expect(view.frames[0]?.name).toBe("main")
  })

  it("reads globals of every kind", () => {
    const values = [
      ["first.name", '"first"'],
      ["first.at", "{x = 1, y = -2}"],
      ["first.path[2].y", "6"],
      ["first.mode", "MODE_RUN"],
      // uint8_t is unsigned char: shown with its character, as GDB shows it.
      ["first.flags.level", "5 '\\005'"],
      ["first.flags.count", "300"],
      ["first.flags.tag", "66 'B'"],
      ["first.gain", "1.5"],
      ["first.total", "-1234567890123"],
      ["second.next->name", '"first"'],
      ["second.next == &first", "1"],
      ["word.real", "1.5"],
      ["word.bytes[3]", "63 '?'"],
      ["banner", '"in flash"'],
      ["sizeof(int)", "2"],
      ["sizeof(first.next)", "2"],
      // Nothing is padded: 12 + 4 + 12 + 2 + 3 + 4 + 8 + 2 + 2.
      ["sizeof(sample_t)", "49"],
      ["first.path[1].x * 10 + 2", "32"],
      ["MODE_FAULT - MODE_RUN", "4"],
    ]
    for (const [expr, want] of values) expect.soft(view.value(expr), expr).toBe(want)
    expect.soft(view.value("&first")).toMatch(/^0x0080[0-9a-f]{4} <first>$/)
    expect.soft(view.value("first.combine")).toMatch(/^0x0000[0-9a-f]{4} <add>$/)
    expect.soft(view.value("greeting")).toMatch(/^0x0080[0-9a-f]{4} "hello, debugger"$/)
  })

  it("sets values of every kind", () => {
    const sets = [
      ["first.at.x", "-300", "-300"],
      ["first.flags.level", "2", "2 '\\002'"],
      ["first.mode", "MODE_FAULT", "MODE_FAULT"],
      ["first.gain", "9 / 4.0", "2.25"],
      ["first.total", "first.total + 1", "-1234567890122"],
      ["first.flags.tag", "'Z'", "90 'Z'"],
      ["first.name", '"abc"', '"abc"'],
      ["second.next", "0", "0x0"],
      ["first.path[1].y", "-7", "-7"],
    ]
    for (const [expr, text, want] of sets) {
      expect.soft(set(expr, text), `${expr} = ${text}`).toBeNull()
      expect.soft(view.value(expr), expr).toBe(want)
    }
    expect.soft(view.value("first.flags.ready"), "beside the bit-field set").toBe("1 '\\001'")
    expect.soft(view.value("first.flags.count"), "beside the bit-field set").toBe("300")
    expect.soft(set("second.next", "&first"), "second.next = &first").toBeNull()
    expect.soft(view.value("second.next->name"), "through the pointer set").toBe('"abc"')
  })

  it("refuses to store into flash", () => {
    expect(set("banner[0]", "'X'")).toMatch(/flash/)
  })

  it("sets a local, w = 1000 at debug.c:96, and steps on over the line", () => {
    s = runTo({ kind: "line", line: 96 })
    expect(s?.reason, "at debug.c:96").toBe("breakpoint")
    expect(set("w", "1000"), "w = 1000").toBeNull()
    expect(view.value("w"), "w read back").toBe("1000")
    m.debug({ op: "breakpoints", list: [] })
    m.debug({ op: "step", step: { kind: "over" } })
    run(1)
    expect(at(), "stepped over the line").toBe("debug.c:97")
  })

  // At -Os the compiler may have used w by then, as GDB would find too.
  if (opt === "O0")
    it("goes on with a local set at a stop: total grows by f + 1000 + c", () => {
      runTo({ kind: "line", line: 96 })
      const [total, f, c] = ["first.total", "f", "c"].map((name) => BigInt(view.value(name)))
      expect(set("w", "1000")).toBeNull()
      m.debug({ op: "breakpoints", list: [] })
      m.debug({ op: "step", step: { kind: "over" } })
      run(1)
      view = stopView(m, di, RAM)
      expect(BigInt(view.value("first.total")) - total).toBe(f + 1000n + c)
    })

  it("stops in walk with its parameters and locals", () => {
    s = runTo({ kind: "line", line: 73 })
    expect(s?.reason).toBe("breakpoint")
    expect(view.frames[0]?.name).toBe("walk")
    expect(view.frames[1]?.name).toBe("main")
    expect(view.value("steps")).toMatch(/^(4|<.*>)$/)
    expect(view.value("s->name")).toBe('"first"')
  })

  if (opt === "O0")
    describe("in the recursion", () => {
      it("stops in factorial(2) with four activations under main, and steps out of two of them", () => {
        s = runTo({ kind: "line", line: 61 })
        for (let i = 0; i < 3 && s?.reason === "breakpoint"; i++) {
          m.debug({ op: "resume" })
          s = run(1)
        }
        view = stopView(m, di, RAM)
        const facts = view.frames.filter((f) => f.name === "factorial")
        expect(at(), "three calls deep").toBe("debug.c:61")
        expect(facts, `three calls deep: ${names(view.frames)}`).toHaveLength(4)
        expect.soft(view.frames[4]?.name, `three calls deep: ${names(view.frames)}`).toBe("main")
        expect.soft(facts.map((_, i) => view.value("n", i)).join(" "), "three calls deep: each with its own n").toBe("2 3 4 5")
        m.debug({ op: "breakpoints", list: [] })
        const out = () => {
          m.debug({ op: "step", step: { kind: "until", addr: view.frames[1].pc, sp: view.frames[0].cfa ?? undefined } })
          s = run(1)
          view = stopView(m, di, RAM)
        }
        out()
        expect.soft(s?.reason, "stepped out once").toBe("step")
        expect.soft(view.value("n"), "stepped out once: n").toBe("3")
        expect.soft(view.frames.filter((f) => f.name === "factorial"), "stepped out once: activations left").toHaveLength(3)
        out()
        expect.soft(view.value("n"), "stepped out twice: n").toBe("4")
      })

      it("steps into factorial from main, onto its first statement", () => {
        runTo({ kind: "line", line: 93 })
        m.debug({ op: "breakpoints", list: [] })
        m.debug({ op: "step", step: { kind: "into" } })
        run(1)
        view = stopView(m, di, RAM)
        expect(at()).toBe("debug.c:61")
        expect(view.value("n")).toBe("5")
      })
    })

  it("stops in the Timer 0 handler, with main under it", () => {
    s = runTo({ kind: "function", name: "__vector_16" })
    expect(s?.reason).toBe("breakpoint")
    expect(view.frames[0]?.name).toBe("__vector_16")
    expect(view.frames.some((f) => f.name === "main"), names(view.frames)).toBe(true)
  })

  it("sets a register and SREG in the core", () => {
    assert(view.regs.arch === "avr")
    const { sreg } = view.regs
    expect.soft(set("r24", "0x5a"), "r24 = 0x5a").toBeNull()
    expect.soft(view.regs.r[24], "r24 read back").toBe(0x5a)
    expect.soft(set("sreg", String(sreg ^ 0x40)), "SREG with T flipped").toBeNull()
    expect.soft(view.regs, "SREG read back").toMatchObject({ sreg: sreg ^ 0x40 })
  })
})

describe("instruction steps through avr-gcc's code", () => {
  it("steps into a function through ICALL, and out of it to the instruction after the ICALL", () => {
    const m = createAvr(ATMEGA328P)
    m.fuses = { low: 0xff, high: 0xd9, extended: 0xfd, lock: 0xff }
    m.setClockFeed({ hz: 16e6, kind: "crystal" })
    m.load(buffer(readFileSync(join(BUILD, "t_call-O0.elf"))), "t_call-O0.elf")
    const symbol = (name: string) => m.firmware!.symbols.find((x) => x.name === name)!.value
    // The first ICALL in run_test: the call through fns[].
    let icall = symbol("run_test")
    while (m.cpu.flash[icall / 2] !== 0x9509) icall += 2
    m.debug({ op: "breakpoints", list: [{ id: "icall", kind: "address", address: icall, enabled: true }] })
    expect(runToStop(m, 1)).toMatchObject({ reason: "breakpoint", pc: icall })
    const sp = m.cpu.sp
    m.debug({ op: "breakpoints", list: [] })
    m.debug({ op: "step", step: { kind: "instruction" } })
    expect(runToStop(m, 0.1)?.reason).toBe("step")
    expect(["f0", "f1", "f2", "f3"].map(symbol)).toContain(m.cpu.pc * 2)
    expect(m.cpu.sp).toBe(sp - 2)
    m.debug({ op: "step", step: { kind: "until", addr: icall + 2, sp } })
    expect(runToStop(m, 0.1)).toMatchObject({ reason: "step", pc: icall + 2 })
    expect(m.cpu.sp).toBe(sp)
  })
})
