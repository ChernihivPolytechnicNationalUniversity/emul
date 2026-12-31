/**
 * The "Nucleo blink" schematic with its committed image loaded into U1, run through the same
 * SimLoop the worker uses. The firmware drives PA5 (D13) into the external LED and PB0/PB7 into
 * the on-board ones; the USER button goes back in through EXTI.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { nucleoBlink } from "@/schematic/examples"
import { nucleoF767Blink } from "@/schematic/examples/discovery"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { coreOn } from "../lib/core-on"
import { EYE_SETTLED } from "../lib/eye"
import { exampleBase64, FIRMWARE } from "../lib/firmware"
import { registerScript } from "../lib/register-script"
import { started } from "../lib/run-bench"

describe("Nucleo variants", () => {
  it.each([
    {
      id: "nucleo-f767zi", from: "nucleo-f429zi", device: 0x451, port: 0x40020400, gate: 1 << 1,
      leds: [["LD1", 0], ["LD2", 7], ["LD3", 14]] as const, pressedHigh: true,
      source: "UM1974 pp. 25, 76, 79, MB1137 pp. 2, 6, RM0410 pp. 78, 185–186, 231–233, 1898",
    },
    {
      id: "nucleo-f446re", from: "nucleo-l476rg", device: 0x421, port: 0x40020000, gate: 1,
      leds: [["LD2", 5]] as const, pressedHigh: false,
      source: "UM1724 pp. 24, 27, 49, 59, MB1136 C-04 pp. 3, 5, RM0390 pp. 55, 143, 185–188, 1283",
    },
  ])("$id drives its user LEDs and reads B1 on PC13 after switching from $from ($source)", ({ id, from, device, port, gate, leds, pressedHigh }) => {
    const { doc, place } = builder(GRID)
    const program = registerScript([
      [0x40023830, gate | (1 << 2)],
      [port, leds.reduce((bits, [, pin]) => bits | (1 << (2 * pin)), 0)],
    ])
    const u = place(id, 0, 0, { firmware: "leds.elf", firmwareData: program.toString("base64") })
    const { loop, run } = started({ ...doc, objects: [{ ...u, def: from }] })
    loop.setDoc(doc)
    const { bus } = coreOn(loop, u.id)
    const lit = (snap: Snapshot) => leds.map(([led]) => led).filter(led => snap.parts[partKey(u.id, led)]?.on)
    expect.soft(lit(run(EYE_SETTLED)), "outputs low").toEqual([])
    expect.soft(bus.read32(0xe0042000) & 0xfff, "device ID").toBe(device)
    const pc13 = () => !!(bus.read32(0x40020810) & (1 << 13))
    expect.soft(pc13(), "PC13 released").toBe(!pressedHigh)
    for (const [led, pin] of leds) {
      bus.write32(port + 0x14, 1 << pin)
      expect.soft(lit(run(EYE_SETTLED)), `pin ${pin} high`).toEqual([led])
    }
    loop.setParts({ ...doc.parts, [partKey(u.id, "B1")]: { pressed: true } })
    run(EYE_SETTLED)
    expect.soft(pc13(), "PC13 pressed").toBe(pressedHigh)
    loop.dispose()
  })
})

describe("nucleo-f767zi", () => {
  it("the gallery cycles LD1–LD3 faster with B1 and prints each on the VCP (UM1974 pp. 25, 27, DS11532 p. 1)", () => {
    const doc = nucleoF767Blink.build(GRID)
    const board = doc.objects.find((o) => o.def === "nucleo-f767zi")!
    const image = readFileSync(join(FIRMWARE, "prebuilt", "nucleo-f767zi-blink.U1.elf"))
    board.props = { ...board.props, firmwareData: image.toString("base64") }
    const { loop, run } = started(doc)
    const port = `${board.id}:VCP-RX`
    loop.setPortFormat(port, 115200, "8N1")
    loop.setPortLines(port, { open: true, dtr: false, rts: false })
    const lit = (snap: Snapshot) => ["LD1", "LD2", "LD3"].filter((id) => snap.parts[partKey(board.id, id)]?.on)

    const slow = run(0.49)
    expect.soft(slow.mcus[board.id]?.sysclk, "SYSCLK").toBe(216e6)
    expect.soft(lit(slow), "before the first 500 ms step").toEqual(["LD1"])
    expect.soft(lit(run(0.1)), "after the first step").toEqual(["LD2"])
    loop.setParts({ ...doc.parts, [partKey(board.id, "B1")]: { pressed: true } })
    expect.soft(lit(run(0.1)), "first fast step").toEqual(["LD3"])
    const wrapped = run(0.1)
    expect.soft(lit(wrapped), "second fast step").toEqual(["LD1"])
    expect.soft(wrapped.ports[port]?.text, "VCP").toBe("LD1\r\nLD2\r\nLD3\r\nLD1\r\n")
    loop.dispose()
  })
})

describe("nucleo-blink: the example through the circuit", () => {
  const doc = nucleoBlink.build(GRID)
  const u = doc.objects.find((o) => o.def === "nucleo-f429zi")!
  const led = doc.objects.find((o) => o.def === "led")!
  u.props = { ...u.props, firmware: "nucleo-blink.elf", firmwareData: exampleBase64("nucleo-blink.elf") }

  const loop = new SimLoop()
  let clock = 0
  const run = (seconds: number, sample?: (snap: Snapshot) => void) => {
    const end = clock + seconds * 1000
    while (clock < end) {
      clock = Math.min(end, clock + 30)
      loop.advance(clock)
      if (sample) sample(loop.snapshot()!)
    }
  }
  const d13 = pinKey(u.id, "CN7-10")

  let booted: Snapshot
  beforeAll(() => {
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(clock)
    run(0.02)
    booted = loop.snapshot()!
  })

  describe("boot", () => {
    it("loads and runs the firmware at 180 MHz", () => {
      const st = booted.mcus[u.id]
      expect(st?.firmware ?? "none", "MCU loaded").toBe("nucleo-blink.elf")
      expect(st?.halted, "halted").toBeFalsy()
      expect(st?.running, "core running").toBe(true)
      expect(st?.sysclk ?? 0, "SYSCLK").toBe(180e6)
    })
  })

  describe("3 s of blinking", () => {
    let snap: Snapshot
    const edges: number[] = []
    const ld2Levels: number[] = []
    let highest = 0
    beforeAll(() => {
      let lastLevel: boolean | null = null
      run(3, (s) => {
        const level = s.pinVoltage[d13] > 1.65
        if (lastLevel !== null && level !== lastLevel) edges.push(s.time)
        lastLevel = level
        highest = Math.max(highest, s.pinVoltage[d13])
        ld2Levels.push(s.parts[partKey(u.id, "LD2")]?.level ?? 0)
      })
      snap = loop.snapshot()!
    })

    it("toggles D13 every HAL_Delay(500), 501 ms", () => {
      const period = edges.length >= 3 ? (2 * (edges[edges.length - 1] - edges[0])) / (edges.length - 1) : 0
      expect.soft(edges.length, "D13 toggles seen in 3 s").toBeNearRel(6, 0.2)
      expect.soft(period, "D13 toggle period").toBeNearRel(1.002, 0.01)
    })

    it("drives the external LED and LD1 (PB0) with D13", () => {
      let seen = snap
      let steadySince = edges[edges.length - 1] ?? 0
      let high = seen.pinVoltage[d13] > 1.65
      while (seen.time - steadySince < EYE_SETTLED) {
        run(0.01, (s) => {
          const level = s.pinVoltage[d13] > 1.65
          if (level !== high) steadySince = s.time
          high = level
          seen = s
        })
      }
      expect.soft(seen.parts[partKey(led.id, "LED")]?.on, "external LED").toBe(high)
      expect.soft(seen.parts[partKey(u.id, "LD1")]?.on ?? false, "LD1").toBe(high)
    })

    it("toggles LD2 (PB7) at 5 Hz", () => {
      const ld2Toggles = ld2Levels.reduce((n, l, i) => (i > 0 && (l > 0.05) !== (ld2Levels[i - 1] > 0.05) ? n + 1 : n), 0)
      expect(ld2Toggles).toBeNearRel(30, 0.1)
    })

    it("holds D13 high at 3.15 V", () => {
      expect(highest, "3.3 V less the pad's drop under both LEDs").toBeNearRel(3.15, 0.03)
    })
  })

  it("toggles LD3 on a press of B1 through the analog switch into EXTI", () => {
    const before = loop.snapshot()!.parts[partKey(u.id, "LD3")]?.on ?? false
    loop.setParts({ [partKey(u.id, "B1")]: { pressed: true } })
    run(0.05)
    loop.setParts({ [partKey(u.id, "B1")]: { pressed: false } })
    run(0.05)
    expect(loop.snapshot()!.parts[partKey(u.id, "LD3")]?.on ?? false).toBe(!before)
  })
})
