/** @module-tag needs-esp8266 */
/** The debugger on firmware/esp8266/examples/Debug as the Arduino core builds it, at -Os. */
import { describe, expect, it } from "vitest"
import { disassemble } from "@/debug/disasm"
import { DebugInfo } from "@/debug/info"
import { MemorySnapshot } from "@/debug/memory"
import { sketch } from "../lib/esp8266"
import { at, lineOf, names, sketchSource, start } from "../lib/esp8266-debug"

const debug = sketch("Debug")

describe("the debugger on the ESP8266", () => {
  it("stops on a line of the sketch with the stack back to loop()", () => {
    const d = start(debug, [at("total += scaled")])
    expect(d.run()).toMatchObject({ reason: "breakpoint", breakpoint: "total += scaled" })
    const { frames } = d.view()
    expect(names(frames).slice(0, 3)).toEqual(["area", "sum", "loop"])
    expect(frames[0]).toMatchObject({ file: expect.stringMatching(/\/Debug\.ino$/), line: lineOf("total += scaled") })
    expect(frames[2].line).toBe(lineOf("int got = sum(3)"))
    expect(names(frames)[3]).toBe("loop_wrapper")
  })

  it("shows locals, parameters, globals, structs and expressions, in the callers too", () => {
    const d = start(debug, [at("int scaled = product * scale")])
    d.run()
    d.resume()
    const v = d.view()
    expect(v.value("product")).toBe("16")
    expect(v.value("scale")).toBe("1")
    expect(v.value("where.x + where.y")).toBe("8")
    expect(v.value("where.name")).toContain("start")
    expect(v.value("ratio")).toBe("1.5")
    expect(v.value("i", 1)).toBe("1")
    expect(v.value("count", 1)).toBe("3")
    expect(v.value("$a1")).toContain(v.regs.sp.toString(16))
  })

  it("steps over, into and out by source lines", () => {
    const d = start(debug, [at("int got = sum(3)")])
    d.run()
    expect(d.step({ kind: "into" }).reason).toBe("step")
    expect(names(d.view().frames)[0]).toBe("sum")
    const caller = d.view().frames[1]
    d.step({ kind: "until", addr: caller.pc, sp: d.view().frames[0].cfa! })
    expect(names(d.view().frames)[0]).toBe("loop")
    expect(d.view().frames[0].line).toBe(lineOf("Serial.println(got)"))
    expect(d.view().value("got")).toBe("48")
    d.step({ kind: "over" })
    expect(d.view().frames[0].line).toBe(lineOf("delay(20)"))
    const before = d.m.time
    d.step({ kind: "over" })
    expect(d.view().frames[0].line).toBe(lineOf("if (where.x == 7)"))
    expect(d.m.time - before).toBeGreaterThan(0.019)
  })

  it("steps into a function the compiler jumps to instead of calling", () => {
    const line = sketchSource("Blink").split("\n").findIndex((l) => l.includes('println("blink")')) + 1
    const d = start(sketch("Blink"), [{ id: "b", kind: "line", path: "Blink.ino", line, enabled: true }])
    d.run()
    d.step({ kind: "into" })
    expect(names(d.view().frames)[0]).toContain("println")
  })

  it("a single instruction moves by one, and timer interrupts do not get in the way", () => {
    const d = start(debug, [at("where.x++")])
    d.run()
    const lines = () => disassemble({ read: (a, n) => d.view().mem.bytes(a, n), symbols: d.di.firmware.symbols, mapping: [], lines: null, arch: "xtensa" }, d.m.cpu.pc, d.m.cpu.pc + 3)
    for (let i = 0; i < 6; i++) {
      const insn = lines().find((l) => l.kind === "insn")!
      const pc = d.m.cpu.pc
      d.step({ kind: "instruction" })
      expect(d.m.cpu.pc, `${i}`).toBe(pc + (insn as { size: number }).size)
    }
  })

  it("stops in an interrupt handler and shows what it interrupted", () => {
    const d = start(debug, [at("hits++")])
    d.run()
    const { frames } = d.view()
    expect(frames[0].name).toContain("tick")
    expect(frames.length).toBeGreaterThan(1)
    expect(d.view().value("hits")).toBe("0")
    d.resume()
    expect(d.view().value("hits")).toBe("1")
  })

  it("goes on with the variables set at a stop", () => {
    const d = start(debug, [at("all += area(where, i)"), at("Serial.println(got)")])
    d.run()
    expect(d.view().set("all", "100")).toEqual([])
    expect(d.view().set("count", "1")).toEqual([])
    expect(d.view().set("where.y", "9")).toEqual([])
    expect(d.view().value("where.y")).toBe("9")
    d.resume()
    // One round of the loop instead of three, and it adds 4 × 9 × 0.
    expect(d.view().value("got")).toBe("100")
  })

  it("sets a register, and refuses to write into flash", () => {
    const d = start(debug, [at("int got = sum(3)")])
    d.run()
    expect(d.view().setRegister("a5", "0x1234")).toEqual([])
    expect(d.view().regs.r[5]).toBe(0x1234)
    expect(d.m.inspect({ write: [{ kind: "memory", addr: 0x40201010, bytes: Uint8Array.of(0) }] }).writeErrors![0]).toContain("flash")
  })

  it("catches a write through a null pointer at the line that did it", () => {
    const d = start(debug, [], true)
    expect(d.run(2)).toMatchObject({ reason: "exception", detail: "write to an address that is not memory: 0x00000000" })
    const { frames } = d.view()
    expect(frames[1].interruptedBy).toBe("write error")
    expect(names(frames)[1]).toBe("loop")
    expect(frames[1].line).toBe(lineOf("*nowhere = got"))
  })

  it("stops at a breakpoint inside a compiled loop, set while the sketch runs", () => {
    const d = start(debug, [])
    d.m.runUntil(0.6)
    expect(d.m.debugStop).toBeNull()
    d.m.debug({ op: "breakpoints", list: [at("all += area(where, i)")] })
    d.run()
    const first = Number(d.view().value("total"))
    d.resume()
    expect(Number(d.view().value("total"))).toBeGreaterThanOrEqual(first)
    expect(names(d.view().frames)[0]).toBe("sum")
  })

  it("disassembles with symbols and the literals a load reads", () => {
    const di = new DebugInfo(new Uint8Array(debug))
    const area = di.firmware.symbols.find((s) => s.name.startsWith("_Z4areaRK"))!
    const mem = new MemorySnapshot(di.firmware.segments)
    const text = disassemble({ read: (a, n) => mem.bytes(a, n), symbols: di.firmware.symbols, mapping: [], lines: di.lines, arch: "xtensa" }, area.value, area.value + area.size)
    expect(text.some((l) => l.kind === "source" && l.line === lineOf("int scaled = product * scale"))).toBe(true)
    expect(text.some((l) => l.kind === "insn" && l.mnemonic === "l32r" && l.comment.includes("<total>"))).toBe(true)
    expect(text.every((l) => l.kind !== "unreadable")).toBe(true)
  })
})
