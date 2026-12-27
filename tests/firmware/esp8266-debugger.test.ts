import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { assignment, registerAssignment } from "@/debug/assign"
import { disassemble } from "@/debug/disasm"
import { evaluateExpression } from "@/debug/eval"
import { DebugInfo } from "@/debug/info"
import { MemorySnapshot } from "@/debug/memory"
import type { BreakpointSpec, DebugStop, DebugWrite, StepRequest } from "@/debug/protocol"
import { unwind, type StackFrame } from "@/debug/unwind"
import { show } from "@/debug/values"
import { ESP_DATA_RAM } from "@/mcu/esp8266/chip"
import { Esp8266 } from "@/mcu/esp8266/mcu"
import type { OptLevel } from "emul-shared/source"
import { buildEsp8266 } from "../../backend/worker/src/esp8266"

const ready = existsSync(path.join(process.env.ESP8266_ROOT ?? "/opt/esp8266", "built", "libraries.json"))
const source = readFileSync(path.resolve(import.meta.dirname, "../../firmware/esp8266/examples/Debug/Debug.ino"), "utf8")
const lineOf = (text: string) => source.split("\n").findIndex((l) => l.includes(text)) + 1
const at = (text: string): BreakpointSpec => ({ id: text, kind: "line", path: "Debug.ino", line: lineOf(text), enabled: true })

function start(elf: Uint8Array, breakpoints: BreakpointSpec[], faults = false) {
  const m = new Esp8266()
  const image = elf.slice().buffer
  m.gpio.wired = 1 << 15
  m.gpio.setExternal(15, false)
  m.load(image)
  m.gpio.setExternal(15, false)
  m.debug({ op: "catch", faults })
  m.debug({ op: "breakpoints", list: breakpoints })
  const di = new DebugInfo(new Uint8Array(image))
  const run = (seconds = 3): DebugStop => {
    m.runUntil(m.time + seconds)
    if (!m.debugStop) throw new Error(`did not stop: ${m.cpu.halted?.message ?? "still running"}`)
    return m.debugStop
  }
  return {
    m, di, run,
    resume: () => (m.debug({ op: "resume" }), run()),
    step: (step: StepRequest) => (m.debug({ op: "step", step }), run()),
    view: () => view(m, di),
  }
}

function view(m: Esp8266, di: DebugInfo) {
  const reply = m.inspect({ regs: true, ranges: [ESP_DATA_RAM] })
  const mem = new MemorySnapshot(di.firmware.segments, reply.memory)
  const frames = unwind(di, reply.regs!, mem)
  const env = (frame: number) => ({ info: di, mem, frame: frames[frame] })
  const scope = (frame: number) => ({ locals: frames[frame].level ? di.variablesOf(frames[frame].level!) : [] })
  const value = (expr: string, frame = 0) => show(env(frame), evaluateExpression(env(frame), scope(frame), expr)).text
  const apply = (write: DebugWrite[]) => m.inspect({ write }).writeErrors
  return {
    frames, value, mem, regs: reply.regs!,
    set: (target: string, text: string, frame = 0) => apply(assignment(env(frame), scope(frame), evaluateExpression(env(frame), scope(frame), target), text)),
    setRegister: (name: string, text: string, frame = 0) => apply(registerAssignment(env(frame), scope(frame), name, text)),
  }
}
const names = (frames: StackFrame[]) => frames.map((f) => f.name.replace(/\(.*/, ""))

describe.skipIf(!ready)("the debugger on the ESP8266", () => {
  const images = new Map<OptLevel, Uint8Array>()
  beforeAll(async () => {
    for (const opt of ["-O0", "-Os"] as const) {
      const out = await buildEsp8266([{ path: "Debug.ino", content: source }], { opt })
      expect(out.error).toBeUndefined()
      images.set(opt, out.elf!)
    }
  })
  const unoptimized = () => images.get("-O0")!

  it.each(["-O0", "-Os"] as const)("%s: stops on a line of the sketch with the stack back to loop()", (opt) => {
    const d = start(images.get(opt)!, [at("total += scaled")])
    expect(d.run()).toMatchObject({ reason: "breakpoint", breakpoint: "total += scaled" })
    const { frames } = d.view()
    expect(names(frames).slice(0, 3)).toEqual(["area", "sum", "loop"])
    expect(frames[0]).toMatchObject({ file: expect.stringMatching(/\/Debug\.ino$/), line: lineOf("total += scaled") })
    expect(frames[2].line).toBe(lineOf("int got = sum(3)"))
    expect(names(frames)).toContain("_ZL12loop_wrapperv")
  })

  it("shows locals, parameters, globals, structs and expressions, in the callers too", () => {
    const d = start(unoptimized(), [at("total += scaled")])
    d.run()
    d.resume()
    const v = d.view()
    expect(v.value("product")).toBe("16")
    expect(v.value("scale")).toBe("1")
    expect(v.value("p.x + p.y")).toBe("8")
    expect(v.value("where.name")).toContain("start")
    expect(v.value("ratio")).toBe("1.5")
    expect(v.value("i", 1)).toBe("1")
    expect(v.value("count", 1)).toBe("3")
    expect(v.value("$a1")).toContain(v.regs.sp.toString(16))
  })

  it("steps over, into and out by source lines", () => {
    const d = start(unoptimized(), [at("where.x++")])
    d.run()
    expect(d.step({ kind: "over" }).reason).toBe("step")
    expect(d.view().frames[0].line).toBe(lineOf("int got = sum(3)"))
    d.step({ kind: "into" })
    expect(names(d.view().frames)[0]).toBe("sum")
    const caller = d.view().frames[1]
    d.step({ kind: "until", addr: caller.pc, sp: d.view().frames[0].cfa! })
    expect(names(d.view().frames)[0]).toBe("loop")
    d.step({ kind: "over" })
    if (d.view().frames[0].line !== lineOf("Serial.println(got)")) d.step({ kind: "over" })
    expect(d.view().frames[0].line).toBe(lineOf("Serial.println(got)"))
    expect(d.view().value("got")).toBe("48")
    d.step({ kind: "over" })
    expect(d.view().frames[0].line).toBe(lineOf("delay(20)"))
    const before = d.m.time
    d.step({ kind: "over" })
    expect(d.view().frames[0].line).toBe(lineOf("if (where.x == 7)"))
    expect(d.m.time - before).toBeGreaterThan(0.019)
  })

  it("steps into a function the compiler jumps to instead of calling", async () => {
    const text = "volatile int seen;\n__attribute__((noinline)) void last(int v) {\n  seen = v;\n}\nvoid setup() {}\nvoid loop() {\n  int now = millis();\n  last(now + 1);\n}\n"
    const out = await buildEsp8266([{ path: "Tail.ino", content: text }])
    const d = start(out.elf!, [{ id: "b", kind: "line", path: "Tail.ino", line: 8, enabled: true }])
    d.run()
    d.step({ kind: "into" })
    expect(d.view().frames[0]).toMatchObject({ line: 3 })
    expect(d.view().frames[0].name).toContain("last")
  })
  it("a single instruction moves by one, and timer interrupts do not get in the way", () => {
    const d = start(unoptimized(), [at("where.x++")])
    d.run()
    const lines = () => disassemble({ read: (a, n) => d.view().mem.bytes(a, n), symbols: d.di.firmware.symbols, mapping: [], lines: null, arch: "xtensa" }, d.m.cpu.pc, d.m.cpu.pc + 3)
    for (let i = 0; i < 6; i++) {
      const insn = lines().find((l) => l.kind === "insn")!
      const pc = d.m.cpu.pc
      d.step({ kind: "instruction" })
      expect(d.m.cpu.pc).toBe(pc + (insn as { size: number }).size)
    }
  })

  it("stops in an interrupt handler and shows what it interrupted", () => {
    const d = start(unoptimized(), [at("hits++")])
    d.run()
    const { frames } = d.view()
    expect(frames[0].name).toContain("tick")
    expect(frames.length).toBeGreaterThan(1)
    expect(d.view().value("hits")).toBe("0")
    d.resume()
    expect(d.view().value("hits")).toBe("1")
  })

  it("sets variables and registers; flash is refused", () => {
    const d = start(unoptimized(), [at("int scaled = product * scale")])
    d.run()
    expect(d.view().set("product", "100")).toEqual([])
    expect(d.view().set("scale", "7")).toEqual([])
    expect(d.view().set("where.y", "9")).toEqual([])
    d.step({ kind: "over" })
    const v = d.view()
    expect(v.value("scaled")).toBe("700")
    expect(v.value("where.y")).toBe("9")
    expect(v.setRegister("a5", "0x1234")).toEqual([])
    expect(d.view().regs.r[5]).toBe(0x1234)
    expect(d.m.inspect({ write: [{ kind: "memory", addr: 0x40201010, bytes: Uint8Array.of(0) }] }).writeErrors![0]).toContain("flash")
  })

  it("catches a write through a null pointer at the line that did it", () => {
    const d = start(unoptimized(), [], true)
    expect(d.run(2)).toMatchObject({ reason: "exception", detail: "write to an address that is not memory: 0x00000000" })
    const { frames } = d.view()
    expect(frames[1].interruptedBy).toBe("write error")
    expect(names(frames)[1]).toBe("loop")
    expect(frames[1].line).toBe(lineOf("*nowhere = got"))
  })

  it("a breakpoint inside a compiled loop is not run past, and without breakpoints the sketch runs as before", () => {
    const d = start(images.get("-Os")!, [])
    d.m.runUntil(0.6)
    expect(d.m.debugStop).toBeNull()
    const plain = start(images.get("-Os")!, [])
    plain.m.runUntil(0.6)
    expect(plain.m.cpu.instructions).toBe(d.m.cpu.instructions)
    d.m.debug({ op: "breakpoints", list: [at("all += area(where, i)")] })
    d.run()
    const first = Number(d.view().value("total"))
    d.resume()
    expect(Number(d.view().value("total"))).toBeGreaterThanOrEqual(first)
    expect(names(d.view().frames)[0]).toBe("sum")
  })

  it("disassembles with symbols and the literals a load reads", () => {
    const di = new DebugInfo(unoptimized())
    const area = di.firmware.symbols.find((s) => s.name.startsWith("_Z4areaRK"))!
    const mem = new MemorySnapshot(di.firmware.segments)
    const text = disassemble({ read: (a, n) => mem.bytes(a, n), symbols: di.firmware.symbols, mapping: [], lines: di.lines, arch: "xtensa" }, area.value, area.value + area.size)
    expect(text.some((l) => l.kind === "source" && l.line === lineOf("int product = p.x * p.y"))).toBe(true)
    expect(text.some((l) => l.kind === "insn" && l.mnemonic === "l32r" && l.comment.includes("<total>"))).toBe(true)
    expect(text.every((l) => l.kind !== "unreadable")).toBe(true)
  })
})
