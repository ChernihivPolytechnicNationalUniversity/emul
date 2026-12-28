/** A core run to a stop of the debugger, and what the UI shows there. */
import { evaluateExpression } from "@/debug/eval"
import type { DebugInfo } from "@/debug/info"
import { MemorySnapshot } from "@/debug/memory"
import { unwind } from "@/debug/unwind"
import { Pending, show } from "@/debug/values"
import type { AvrMcu } from "@/mcu/avr/mcu"
import type { Stm32 } from "@/mcu/stm32f429"

type Core = Stm32 | AvrMcu

/** Runs until the core stops for the debugger, at most `seconds` of its time. */
export function runToStop(m: Core, seconds: number) {
  const end = m.time + seconds
  while (m.time < end && !m.debugStop && m.cpu.halted === null) m.runUntil(Math.min(end, m.time + 0.002))
  return m.debugStop
}

/** Registers and `ram` read from the core, the stack unwound, expressions evaluated. */
export function stopView(m: Core, di: DebugInfo, ram: { addr: number; size: number }[]) {
  const reply = m.inspect({ regs: true, ranges: ram })
  const mem = new MemorySnapshot(di.firmware.segments, reply.memory)
  // As the session does: what the unwinding reached for and did not have is fetched, and the stack walked again.
  let frames = unwind(di, reply.regs!, mem)
  for (let round = 0; round < 4; round++) {
    const misses = mem.takeMisses()
    if (!misses.length) break
    for (const c of m.inspect({ ranges: misses }).memory) mem.add(c)
    frames = unwind(di, reply.regs!, mem)
  }
  /** An expression in a frame, as the watch list shows it; memory the snapshot lacks is fetched as the session would. */
  const value = (expr: string, frame = 0) => {
    for (let round = 0; ; round++) {
      const f = frames[frame]
      const env = { info: di, mem, frame: f }
      let shown: string
      try {
        const v = evaluateExpression(env, { locals: f.level ? di.variablesOf(f.level) : [] }, expr)
        const s = show(env, v)
        if (!s.pending) return s.text
        shown = s.text
      } catch (e) {
        if (!(e instanceof Pending)) return `<${(e as Error).message}>`
        shown = "…"
      }
      const misses = mem.takeMisses()
      if (!misses.length || round > 4) return shown
      for (const c of m.inspect({ ranges: misses }).memory) mem.add(c)
    }
  }
  return { frames, mem, value, regs: reply.regs! }
}
