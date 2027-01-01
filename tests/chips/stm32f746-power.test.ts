import { beforeAll, describe, expect, it, vi } from "vitest"
import { STM32F429ZI, STM32F746IG } from "@/mcu/chip"
import { parsePad, type Stm32 } from "@/mcu/stm32f429"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { exampleOnChip } from "../lib/example-on-chip"
import { example } from "../lib/firmware"
import { open746 } from "../lib/open746"

const DONE = 0xc0ffee00
const PB6 = parsePad("PB6")!
const PA0 = parsePad("PA0")!
const PVDO = 1 << 2
const BRE_BRR = 0x208
const MAGIC = 0xb5a7c0de
const EXTI_PENDING = 0x40013c14
const PVD_LINE = 1 << 16

/** The words an exam image has filled in: how many is in the low byte of its header. */
function results({ word }: ReturnType<typeof exampleOnChip>) {
  const header = word("results")
  return { done: (header & ~0xff) >>> 0 === DONE, list: Array.from({ length: header & 0xff }, (_, i) => word("results", i + 1)) }
}

describe("STM32F746 PVD at PLS = 101 (DS10916 Table 23: 2.84 V falling, 2.93 V rising)", () => {
  it("sets PVDO below the falling threshold and clears it above the rising one, an interrupt each time", () => {
    const chip = exampleOnChip(STM32F746IG, "exam-pvd.elf")
    const { mcu } = chip
    for (const [what, vdd, pvdo, edges, led] of [
      ["3.3 V", 3.3, 0, [], "low"],
      ["just above the falling threshold", 2.85, 0, [], "low"],
      ["below it", 2.83, 1, [1], "high"],
      ["inside the 100 mV hysteresis", 2.92, 1, [1], "high"],
      ["above the rising threshold", 2.94, 0, [1, 0], "low"],
      ["a deep sag", 2.0, 1, [1, 0, 1], "high"],
      ["the recovery", 3.3, 0, [1, 0, 1, 0], "low"],
    ] as const) {
      mcu.setSupply(vdd)
      mcu.run(0.001)
      const { done, list } = results(chip)
      expect.soft(done, `${what}: firmware set up`).toBe(true)
      expect.soft(list.slice(0, 2), `${what}: PVDO before and after PVDE`).toEqual([0, 0])
      expect.soft(mcu.pwr.get("CSR1") & PVDO ? 1 : 0, `${what}: PVDO`).toBe(pvdo)
      expect.soft(list.slice(2), `${what}: what each interrupt read`).toEqual(edges)
      expect.soft(mcu.padDrive(PB6), `${what}: PB6`).toBe(led)
      expect.soft(mcu.bus.peek(EXTI_PENDING, 4)! & PVD_LINE, `${what}: EXTI16 served`).toBe(0)
    }
  })

  it("reports a part it has no PVD thresholds for instead of leaving PVDO silently clear", () => {
    const { mcu } = exampleOnChip(STM32F429ZI, "exam-pvd.elf", { seconds: 0.001 })
    expect(mcu.unmodelled.summary().map((u) => u.block)).toContain("PVD: no thresholds for this part, PVDO stays 0")
  })
})

describe("STM32F746 PVD on a VDD that swings between 3.3 V and 2.7 V at 50 Hz", () => {
  const { doc, place, wire } = builder(GRID)
  const dd = place("stm32f746ig", 0, 0, { firmware: "exam-pvd.elf", firmwareData: example("exam-pvd.elf").toString("base64") })
  const source = place("pulse-source", -12, 0, { high: "3.3 V", low: "2.7 V", freq: "50 Hz", duty: "50", rint: "0.1 Ω" })
  const gnd = place("ground", -12, 8)
  const load = place("resistor", -12, 12, { value: "10 kΩ" })
  wire(dd, "PB6", load, "1")
  wire(load, "2", gnd, "GND")
  wire(source, "+", dd, "VDD")
  wire(source, "+", dd, "VDDA")
  wire(source, "-", gnd, "GND")
  wire(dd, "VSS", gnd, "GND")
  wire(dd, "VSSA", gnd, "GND")
  const loop = new SimLoop()
  let clock = 0
  const runTo = (ms: number) => {
    while (clock < ms) loop.advance((clock = Math.min(ms, clock + 1)))
    return loop.snapshot()!
  }
  const samples: { ms: number; vdd: number; led: number }[] = []

  beforeAll(async () => {
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(clock)
    await vi.waitUntil(() => !loop.booting, { interval: 10, timeout: 60_000 })
    for (const ms of [5, 15, 25, 35, 45, 55]) {
      const snap: Snapshot = runTo(ms)
      samples.push({ ms, vdd: snap.pinVoltage[pinKey(dd.id, "VDD")], led: snap.pinVoltage[pinKey(dd.id, "PB6")] })
    }
  })

  it("keeps the core running through the sags", () => {
    expect(loop.snapshot()!.mcus[dd.id]?.running).toBe(true)
  })

  it("drives PB6 from the PVD interrupt: low on the 3.3 V half, high on the 2.7 V half", () => {
    for (const s of samples) {
      const sagging = s.vdd < 3
      expect.soft(s.led, `PB6 at ${s.ms} ms, VDD ${s.vdd.toFixed(2)} V`).toBeNear(sagging ? s.vdd : 0, 0.1)
    }
    expect(samples.filter((s) => s.vdd < 3)).toHaveLength(3)
  })
})

describe("STM32F746 backup SRAM, kept by its regulator", () => {
  type Reset = Parameters<Stm32["reset"]>
  const POWER_CUT_ON_VBAT: Reset = ["por", { backup: true }]
  const PROBE: Reset = ["por", { backup: true, supplyKept: true }]
  const BACKUP_DOMAIN: Reset = ["por", { supplyKept: true }]

  /** Each boot leaves its pattern, and the backup regulator on if WAKEUP was held, off if not. */
  function board() {
    const chip = exampleOnChip(STM32F746IG, "exam-bkpsram.elf")
    const { mcu } = chip
    return ({ wakeup, after }: { wakeup: boolean; after?: Reset }) => {
      if (after) mcu.reset(...after)
      mcu.setPad(PA0, wakeup)
      mcu.run(0.01)
      const [clockless, magic, boots, last, breAtBoot, withoutDbp, breAfter, narrow] = results(chip).list
      return { clockless, magic, boots, last, breAtBoot, withoutDbp, breAfter, narrow, led: mcu.padDrive(PB6), throughPowerCut: mcu.backupKept }
    }
  }

  it("reads zero with its interface clock off, ignores writes without DBP, takes bytes and halfwords", () => {
    const b = board()({ wakeup: true })
    expect.soft(b.clockless, "BKPSRAMEN clear").toBe(0)
    expect.soft(b.magic, "fresh").toBe(0)
    expect.soft(b.withoutDbp, "written before DBP").toBe(0)
    expect.soft(b.breAfter, "BRE then BRR").toBe(BRE_BRR)
    expect.soft(b.narrow, "byte at 0x10, halfword at 0x12").toBe(0xcdef00ab)
  })

  it("keeps its contents and BRE through a power cut on VBAT with the regulator on, and not with it off", () => {
    const boot = board()
    boot({ wakeup: true })
    expect.soft(boot({ wakeup: false, after: POWER_CUT_ON_VBAT }), "the regulator was on; the last word is 4 KB up").toMatchObject({ magic: MAGIC, boots: 1, last: ~MAGIC >>> 0, breAtBoot: BRE_BRR, led: "high" })
    expect.soft(boot({ wakeup: false, after: POWER_CUT_ON_VBAT }), "that boot turned it off").toMatchObject({ magic: 0, last: 0, breAtBoot: 0, led: "low" })
  })

  it("keeps its contents through a system reset and a probe reset with BRE off: VDD never went", () => {
    const boot = board()
    boot({ wakeup: false })
    expect.soft(boot({ wakeup: false, after: ["system"] }), "system reset").toMatchObject({ magic: MAGIC, breAtBoot: 0 })
    expect.soft(boot({ wakeup: false, after: PROBE }), "probe reset").toMatchObject({ magic: MAGIC, breAtBoot: 0, throughPowerCut: false })
  })

  it("keeps its contents through Standby only with the regulator on", () => {
    const boot = board()
    boot({ wakeup: true })
    expect.soft(boot({ wakeup: false, after: ["standby"] }).magic, "BRE was on").toBe(MAGIC)
    expect.soft(boot({ wakeup: false, after: ["standby"] }).magic, "BRE was off").toBe(0)
  })

  it("keeps BRE and BRR through a system reset, and clears both with a backup-domain reset", () => {
    const boot = board()
    boot({ wakeup: true })
    expect.soft(boot({ wakeup: true, after: ["system"] }).breAtBoot, "system reset").toBe(BRE_BRR)
    expect.soft(boot({ wakeup: true, after: BACKUP_DOMAIN }).breAtBoot, "backup domain reset, VDD kept").toBe(0)
  })

  it("loses its contents and BRE when VBAT goes too", () => {
    const boot = board()
    boot({ wakeup: true })
    expect(boot({ wakeup: false, after: ["por"] })).toMatchObject({ magic: 0, breAtBoot: 0 })
  })
})

describe("STM32F746 backup SRAM on an Open746I-C with a CR2032 on VBAT", () => {
  it("lasts a power cut only with the regulator on, and a RESET press either way", { tags: ["slow"] }, () => {
    const battery = { VBATJ: { on: false }, BOOT: { on: false } }
    const { u, run, setParts } = open746("exam-bkpsram.elf", (u, b) => {
      const cell = b.place("battery", 30, 60, { chem: "li-mno2", cells: "1", capacity: "220 mAh" })
      const gnd = b.place("ground", 34, 66)
      b.wire(cell, "+", u, "VBAT")
      b.wire(gnd, "GND", u, "P24-1")
      b.wire(cell, "-", gnd, "GND")
    }, { ...battery, WAKEUP: { pressed: true } })
    /** LED1 says whether the firmware found its pattern. */
    const seen = (snap: Snapshot) => {
      const { running, powered, backupKept } = snap.mcus[u.id]
      return { running, powered, backupKept, led1: snap.parts[partKey(u.id, "LED1")]?.on ?? false }
    }
    const powerCut = (what: string) => {
      setParts({ ...battery, MUSB: { on: false } })
      expect.soft(seen(run(150, 30)).powered, `${what}: core off`).toBe(false)
      setParts(battery)
      return seen(run(240, 30))
    }

    expect.soft(seen(run(150, 30)), "first boot, WAKEUP held: the regulator on, nothing kept").toMatchObject({ running: true, led1: false })
    expect.soft(powerCut("first cut"), "after the first cut; this boot turns the regulator off").toMatchObject({ backupKept: true, led1: true })
    expect.soft(powerCut("second cut"), "after the second cut, with the regulator off").toMatchObject({ backupKept: true, led1: false })
    setParts({ ...battery, RESET: { pressed: true } })
    expect.soft(seen(run(90, 30)).powered, "held in reset").toBe(false)
    setParts(battery)
    expect.soft(seen(run(150, 30)), "after RESET with the regulator off: VDD stayed").toMatchObject({ running: true, led1: true })
  })
})
