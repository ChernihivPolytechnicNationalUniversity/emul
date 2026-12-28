/** An ESP8266 program under the debugger, and what the UI shows of it at a stop. */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { assignment, registerAssignment } from "@/debug/assign"
import { evaluateExpression } from "@/debug/eval"
import { DebugInfo } from "@/debug/info"
import { MemorySnapshot } from "@/debug/memory"
import type { BreakpointSpec, DebugStop, DebugWrite, StepRequest } from "@/debug/protocol"
import { unwind, type StackFrame } from "@/debug/unwind"
import { show } from "@/debug/values"
import { ESP_DATA_RAM } from "@/mcu/esp8266/chip"
import { Esp8266 } from "@/mcu/esp8266/mcu"
import { FIRMWARE } from "./firmware"

export const sketchSource = (name: string) => readFileSync(join(FIRMWARE, "esp8266", "examples", name, `${name}.ino`), "utf8")
const source = sketchSource("Debug")
/** Lines of firmware/esp8266/examples/Debug, by their text. */
export const lineOf = (text: string) => source.split("\n").findIndex((l) => l.includes(text)) + 1
export const at = (text: string): BreakpointSpec => ({ id: text, kind: "line", path: "Debug.ino", line: lineOf(text), enabled: true })

export function start(image: ArrayBuffer, breakpoints: BreakpointSpec[], faults = false) {
  const m = new Esp8266()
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
export const names = (frames: StackFrame[]) => frames.map((f) => f.name.replace(/\(.*/, ""))
