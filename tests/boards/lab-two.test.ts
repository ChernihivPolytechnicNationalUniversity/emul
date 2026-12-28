import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { partKey } from "@/schematic/types"
import { Lab2Bench, type Joy } from "../lib/lab2-bench"

const ELF = "lab2-f746.elf"
const SYSCLK = 50e6
const COUNTS = (999 + 1) * (1000 + 1)
const PERIOD = COUNTS / SYSCLK
const PWM_HZ = SYSCLK / COUNTS
const PADS = ["PD12", "PD13", "PD14"] as const
const DUTY_START = 950
const DUTY_MIN = 50
const DUTY_MAX = 950
const u32 = (x: number) => x >>> 0
const STEP: Record<Joy, (d: number) => number> = {
  JOY_A: (d) => (u32(d + 10) > DUTY_MAX ? DUTY_MAX : u32(d + 10)),
  JOY_B: (d) => (u32(d + 100) > DUTY_MAX ? DUTY_MAX : u32(d + 100)),
  JOY_C: (d) => (u32(d - 1) < DUTY_MIN ? DUTY_MIN : u32(d - 10)),
  JOY_D: (d) => (u32(d - 100) < DUTY_MIN ? DUTY_MIN : u32(d - 100)),
  JOY_CTR: () => DUTY_MIN,
}
const SEQUENCE: Joy[] = ["JOY_A", "JOY_D", "JOY_D", "JOY_C", "JOY_B", "JOY_CTR", "JOY_C", "JOY_B", "JOY_A", "JOY_D", "JOY_B", "JOY_B"]

describe("lab-two, the lecturer's Laba2.elf on the Open746I-C", () => {
  let b: Lab2Bench
  const duty = async () => (await b.words("duty_cycle", 1))[0]
  const measured = (pad: string) => {
    const from = b.time
    b.run(3 * PERIOD)
    return b.pwm(pad, from)
  }

  beforeEach(async () => {
    b = new Lab2Bench({ elf: ELF, probes: [...PADS], bounce: false })
    await b.boot()
    b.run(0.1)
  })
  afterEach(() => b.dispose())

  it("runs at 50 MHz from the 8 MHz crystal through PLLM 8, PLLN 100, PLLP 2", () => {
    const st = b.snapshot().mcus[b.u]
    expect(st?.halted, "halted").toBeFalsy()
    expect(st?.sysclk).toBe(SYSCLK)
  })

  it("lights USERLED3 and USERLED4 (PH4, PI8), not LEDs 1–4 as its comments say", () => {
    const parts = b.snapshot().parts
    expect(["LED1", "LED2", "LED3", "LED4"].map((led) => parts[partKey(b.u, led)]?.on)).toEqual([false, false, true, true])
  })

  it(`puts TIM4 PWM on PD12–PD14 at ${PWM_HZ.toFixed(3)} Hz, starting at pulses 999, 499 and 0`, () => {
    for (const [pad, pulse] of [["PD12", 999], ["PD13", 499]] as const) {
      const pwm = measured(pad)
      expect(1 / pwm.period, `${pad} frequency`).toBeNearRel(PWM_HZ, 1e-6)
      expect(pwm.duty, `${pad} duty`).toBeNear(pulse / 1001, 1e-6)
    }
    expect(b.edges("PD14"), "PD14 at pulse 0 stays low").toHaveLength(0)
  })

  it("steps one duty for all channels a press: A +1 %, B +10 %, C −1 %, D −10 %, the centre to 5 %", async () => {
    let want = DUTY_START
    expect(await duty()).toBe(want)
    for (const joy of SEQUENCE) {
      await b.press(joy)
      want = STEP[joy](want)
      expect.soft(await duty(), `after ${joy}`).toBe(want)
    }
    for (const pad of PADS) expect(measured(pad).duty, pad).toBeNear(want / 1001, 1e-6)
  })

  it("wraps its unsigned duty on D below 10 %, and the LEDs go fully on", async () => {
    await b.press("JOY_CTR")
    await b.press("JOY_D")
    expect(await duty()).toBe(u32(DUTY_MIN - 100))
    const from = b.time
    b.run(3 * PERIOD)
    for (const pad of PADS) {
      const edges = b.edges(pad)
      expect(edges.filter((e) => e.time > from), `${pad} stops switching`).toEqual([])
      expect(edges[edges.length - 1].level, `${pad} stays high: CCR1 = ${u32(DUTY_MIN - 100) & 0xffff} > ARR`).toBe(true)
    }
    await b.press("JOY_B")
    expect(await duty(), "B adds 100 and wraps back to 50").toBe(DUTY_MIN)
  })
})

describe("lab-two, the lecturer's, with the joystick bouncing as shipped", () => {
  let b: Lab2Bench

  beforeEach(async () => {
    b = new Lab2Bench({ elf: ELF })
    await b.boot()
    b.run(0.1)
  })
  afterEach(() => b.dispose())

  it("takes several steps for one press: no debounce, so every re-strike's falling edge counts", async () => {
    await b.press("JOY_CTR")
    const steps: number[] = []
    for (let i = 0; i < 3; i++) {
      const before = (await b.words("duty_cycle", 1))[0]
      await b.press("JOY_A")
      steps.push(((await b.words("duty_cycle", 1))[0] - before) / 10)
    }
    expect(Math.max(...steps), `steps per press of A: ${steps.join(", ")}`).toBeGreaterThan(1)
  })
})

describe("lab-two, our own (stm32_labs lab2-v3, unchanged), the joystick bouncing as shipped", () => {
  const ELF = "lab2-rgb-pwm.elf"
  const SYSCLK = 216e6
  const PWM_HZ = 100
  const PERIOD = 1 / PWM_HZ
  const LEVEL_MIN = 5
  const LEVEL_MAX = 95
  const RING = LEVEL_MAX - LEVEL_MIN + 1
  const DIES = { R: "PD12", G: "PD13", B: "PD14" } as const
  type Die = keyof typeof DIES
  const STEPS: Partial<Record<Joy, [Die, number]>> = { JOY_C: ["R", 5], JOY_B: ["G", 10], JOY_A: ["B", 30] }

  const ring = (level: number) => (level > LEVEL_MAX ? level - RING : level)

  let b: Lab2Bench
  let levels: Record<Die, number>
  const duty = (die: Die) => {
    const from = b.time
    b.run(4 * PERIOD)
    return b.pwm(DIES[die], from)
  }
  const expectLevels = (label: string) => {
    for (const die of Object.keys(DIES) as Die[]) {
      const pwm = duty(die)
      expect.soft(1 / pwm.period, `${label}: ${die} at ${PWM_HZ} Hz`).toBeNearRel(PWM_HZ, 1e-6)
      expect.soft(pwm.duty, `${label}: ${die} at ${levels[die]} %`).toBeNear(levels[die] / 100, 1e-6)
    }
  }

  beforeEach(async () => {
    b = new Lab2Bench({ elf: ELF, probes: Object.values(DIES), rgb: { ...DIES } })
    levels = { R: LEVEL_MIN, G: LEVEL_MIN, B: LEVEL_MIN }
    await b.boot()
    b.run(0.1)
  })
  afterEach(() => b.dispose())

  it("runs at 216 MHz and starts every die at 5 % of a 100 Hz period", { tags: ["slow"] }, () => {
    expect(b.snapshot().mcus[b.u]?.sysclk).toBe(SYSCLK)
    expectLevels("boot")
  })

  it.each(Object.entries(STEPS) as [Joy, [Die, number]][])("%s steps its die once per press for all the bouncing, and wraps round past 95 %", { tags: ["slow"] }, async (joy, [die, step]) => {
    const presses = Math.ceil((LEVEL_MAX - levels[die]) / step) + 1
    for (let i = 0; i < presses; i++) {
      await b.press(joy)
      levels[die] = ring(levels[die] + step)
    }
    expect(levels[die], "the walk went past 95 % and wrapped").toBeLessThan(LEVEL_MAX)
    expectLevels(`${presses} presses of ${joy}`)
  })

  it("D changes nothing, and the centre puts all three dies at 95 %", { tags: ["slow"] }, async () => {
    await b.press("JOY_D")
    expectLevels("after D")
    await b.press("JOY_CTR")
    levels.R = levels.G = levels.B = LEVEL_MAX
    expectLevels("after the centre")
  })
})
