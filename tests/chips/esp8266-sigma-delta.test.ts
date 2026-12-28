/** @module-tag needs-esp8266 */
import { beforeAll, describe, expect, it } from "vitest"
import { Esp8266 } from "@/mcu/esp8266/mcu"
import { sketch } from "../lib/esp8266"

const PIN = 5
const TICK = 256 / 80e6

describe("sigma-delta output", () => {
  const m = new Esp8266()
  const marks: Record<string, number> = {}
  let detached: { drive: Esp8266["edges"][number]["drive"] | undefined; expiry: number }
  let fast: Esp8266["edges"]
  /** One run of the sketch to its end: the tests only read it. */
  beforeAll(() => {
    m.load(sketch("Sigma"))
    m.gpio.wired = 1 << 15
    m.gpio.setExternal(15, false)
    for (let t = 0.001; t < 1.5 && !m.serial.includes("detached"); t = m.time + 0.001) {
      m.runUntil(t)
      const last = [...m.serial.matchAll(/duty \d+(?=\n)/g)].at(-1)?.[0]
      if (!last || marks[last]) continue
      marks[last] = m.time
      m.runUntil(m.time + 0.017)
    }
    m.runUntil(m.time + 0.01)
    detached = { drive: m.edges.filter((e) => e.pin === PIN).at(-1)?.drive, expiry: m.gpio.sigma.expiry }
    m.runUntil(m.time + 0.08)
    const from = m.time
    m.runUntil(from + 0.0005)
    fast = m.edges.filter((e) => e.pin === 4 && e.time > from + 1e-5 && e.time < from + 0.0004)
  })
  const window = (duty: number) => {
    const from = marks[`duty ${duty}`] + 0.001
    const all = m.edges.filter((e) => e.pin === PIN)
    const inside = all.filter((e) => e.time >= from && e.time < from + 0.015)
    let high = 0
    let at = from
    let level = all.filter((e) => e.time < from).at(-1)?.drive === "high"
    for (const e of [...inside, { drive: null, time: from + 0.015 }]) {
      if (level) high += e.time - at
      at = e.time
      level = e.drive === "high"
    }
    return { inside, share: high / 0.015 }
  }

  it("keeps the duty cycle and the pulse width the driver asks for", () => {
    expect(m.cpu.halted).toBeNull()
    expect(m.serial).toContain("freq 1220")
    for (const duty of [1, 64, 128, 200, 255]) expect(window(duty).share, `duty ${duty}`).toBeCloseTo(duty / 256, 3)
    for (const duty of [64, 128, 200]) {
      const { inside } = window(duty)
      const width = duty <= 128 ? "high" : "low"
      const pulses = inside.slice(1).flatMap((e, i) => (inside[i].drive === width ? [e.time - inside[i].time] : []))
      expect(pulses.length, `${duty}`).toBeGreaterThan(500)
      for (const p of pulses) expect(p, `${duty} ${p}`).toBeCloseTo(TICK, 8)
    }
  })

  it("stays low at zero and gives the pin back when detached", () => {
    expect(window(0).inside).toEqual([])
    expect(window(0).share).toBe(0)
    expect(detached).toEqual({ drive: "high", expiry: Infinity })
  })

  it("gives 25% as one 12.5 ns pulse in four at the full 80 MHz", () => {
    expect(m.serial).toContain("fast")
    expect(fast.length).toBeGreaterThan(10000)
    const ticks = fast.slice(1).map((e, i) => (fast[i].drive === "high" ? "h" : "l") + Math.round((e.time - fast[i].time) * 80e6))
    expect([...new Set(ticks)].sort()).toEqual(["h1", "l3"])
  })
})
