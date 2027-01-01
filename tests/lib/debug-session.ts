import { expect } from "vitest"
import { DebugInfo } from "@/debug/info"
import { assignment, registerAssignment } from "@/debug/assign"
import { evaluateExpression } from "@/debug/eval"
import { MemorySnapshot } from "@/debug/memory"
import { boardFromObject, DebugController, provideAnalysis } from "@/debug/session"
import { unwind } from "@/debug/unwind"
import { Pending, show } from "@/debug/values"
import { parseFirmware } from "@/mcu/elf"
import { Rp2350 } from "@/mcu/rp2350/mcu"
import { run } from "./rp2350"

provideAnalysis({ parseFirmware, MemorySnapshot, DebugInfo, unwind, evaluateExpression, Pending, show, assignment, registerAssignment })

/** A program on a Pico 2 under the debugger as the page drives it, stopped at a function. */
export function debugSession(image: Uint8Array, name: string, at: string) {
  const m = new Rp2350()
  m.load(new Uint8Array(image).buffer, name)
  const debug = new DebugController({ setRunning: () => {}, reveal: () => {} })
  debug.attach({ command: (_, cmd) => m.debug(cmd), inspect: (_, req) => Promise.resolve(m.inspect(req)), resetCore: () => m.reset() })
  const breakpoints = [{ id: at, kind: "function" as const, name: at, enabled: true }]
  debug.sync([boardFromObject({ id: "U1", props: { firmware: name, firmwareData: Buffer.from(image).toString("base64") }, debug: { breakpoints } }, "RP2350A")])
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
