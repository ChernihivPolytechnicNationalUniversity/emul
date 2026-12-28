/**
 * The Open746I-C board on its own, running the lab 1 firmware: the joystick pulls its pins to ground, WAKEUP lifts PA0, the board runs from the module's USB (SW1 at USB) or from the USART1 USB or
 * the jack through S2 (SW1 at 5Vin), and is dead with its source unplugged.
 */
import { connect } from "@/schematic/builder"
import { beforeAll, describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { lab1Board } from "@/schematic/examples"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { started } from "../lib/run-bench"
import { example } from "../lib/firmware"

const LEDS = ["LED1", "LED2", "LED3", "LED4"]
const elf = example("lab1-f746.elf")

describe("open746 running lab 1", () => {
  const doc = lab1Board.build(GRID)
  const u = doc.objects.find((o) => o.def === "open746i-c")!
  u.props = { ...u.props, firmware: "lab1-f746.elf", firmwareData: elf.toString("base64") }

  const ledOn = (s: Snapshot, id: string) => s.parts[partKey(u.id, id)]?.on ?? false
  const ledStr = (s: Snapshot) => LEDS.map((l) => (ledOn(s, l) ? "●" : "○")).join("")
  const v = (s: Snapshot, pin: string) => s.pinVoltage[pinKey(u.id, pin)]
  const BOOT = partKey(u.id, "BOOT")
  const FLASH = { [BOOT]: { on: false } }
  const RESET = partKey(u.id, "RESET")
  const press = (loop: SimLoop, part: string, pressed: boolean) => loop.setParts({ ...FLASH, [partKey(u.id, part)]: { pressed } })

  describe("boot on the module's USB (SW1 at USB), the USART1 USB plugged for the serial port", () => {
    let snap: Snapshot
    beforeAll(() => {
      snap = started(doc).run(0.05)
    })

    it("runs the firmware at 50 MHz from the 8 MHz crystal", () => {
      const st = snap.mcus[u.id]
      expect(st?.firmware ?? "none", "MCU loaded").toBe("lab1-f746.elf")
      expect(st?.halted, "halted").toBeFalsy()
      expect(st?.running, "core running").toBe(true)
      expect(st?.sysclk ?? 0, "SYSCLK").toBe(50e6)
      expect(st?.clock.hse ? `${st.clock.hse.kind} ${st.clock.hse.hz / 1e6} MHz` : "none", "HSE").toBe("crystal 8 MHz")
    })

    it("brings up the rails", () => {
      expect.soft(v(snap, "P23-1"), "3V3 rail (P23)").toBeNear(3.3, 0.02)
      expect.soft(v(snap, "P22-1"), "5V rail (P22)").toBeNear(5, 0.05)
      expect.soft(v(snap, "CN2-2"), "Arduino IOREF on 3.3 V").toBeNear(3.3, 0.02)
      expect.soft(v(snap, "P13-17"), "NRST idles high").toBeNear(3.3, 0.02)
      expect.soft(snap.parts[partKey(u.id, "PWR")]?.on, "PWR LED").toBe(true)
    })

    it("pulls joystick C up and holds WAKEUP down", () => {
      expect.soft(v(snap, "P12-8"), "PD4 on P12-8").toBeNear(3.3, 0.05)
      expect.soft(v(snap, "CN3-1"), "PA0 (A0)").toBeNear(0, 0.02)
    })

    it("lights LED1", () => expect(ledStr(snap)).toBe("●○○○"))
  })

  it("pulls PD4 to ground with joystick C and lifts PA0 with WAKEUP", () => {
    const { loop, run } = started(doc)
    run(0.05)
    press(loop, "JOY_C", true)
    let snap = run(0.05)
    expect.soft(v(snap, "P12-8"), "PD4 while C is pressed").toBeNear(0, 0.05)
    expect.soft(v(snap, "P12-10"), "PD5 untouched").toBeNear(3.3, 0.05)
    press(loop, "JOY_C", false)
    press(loop, "WAKEUP", true)
    snap = run(0.05)
    expect.soft(v(snap, "P12-8"), "PD4 released").toBeNear(3.3, 0.05)
    expect.soft(v(snap, "CN3-1"), "PA0 while K1 is pressed: 3.3 V through R5, R6 sits on K1's side").toBeNear(3.3, 0.05)
    press(loop, "WAKEUP", false)
    expect.soft(v(run(0.05), "CN3-1"), "PA0 back down").toBeNear(0, 0.02)
  })

  it("frees PD4 from the joystick and PA0 from K1 with JMP4 and JMP6 open", () => {
    const { loop, run } = started(doc)
    run(0.05)
    loop.setParts({
      [partKey(u.id, "JMP4_3")]: { on: false },
      [partKey(u.id, "JMP6")]: { on: false },
      [partKey(u.id, "JOY_C")]: { pressed: true },
      [partKey(u.id, "WAKEUP")]: { pressed: true },
    })
    const snap = run(0.1)
    expect.soft(v(snap, "P12-8"), "PD4 with C pressed").toBeNear(3.3, 0.05)
    expect.soft(v(snap, "CN3-1"), "PA0 with K1 pressed (pad pull-down only)").toBeNear(0, 0.05)
  })

  describe("as it comes, BOOT at SYSTEM for flashing", () => {
    it("runs the image it was given, lands in the loader on a RESET, and runs again on one at FLASH", () => {
      const { loop: fresh, run: step } = started(doc)
      expect.soft(ledStr(step(0.1)), "started by the loader's Go").toBe("●○○○")
      fresh.setParts({ [RESET]: { pressed: true } })
      step(0.05)
      fresh.setParts({})
      const snap = step(0.1)
      expect.soft(v(snap, "BOOT0"), "BOOT0 high").toBeNear(2.64, 0.05)
      expect.soft(ledStr(snap), "in the loader after the RESET").toBe("○○○○")
      expect.soft(snap.mcus[u.id].unmodelled.some((x) => /bootloader/.test(x.block)), "which is said not to be modelled").toBe(true)
      fresh.setParts({ ...FLASH, [RESET]: { pressed: true } })
      step(0.05)
      fresh.setParts(FLASH)
      const back = step(0.1)
      expect.soft(v(back, "BOOT0"), "BOOT0 low").toBeNear(0, 0.05)
      expect.soft(ledStr(back), "the image again").toBe("●○○○")
    })
  })

  describe("flashed with BOOT at SYSTEM", () => {
    it("starts the image through the loader's Go", () => {
      const { loop, run } = started(doc)
      loop.setParts({ [BOOT]: { on: true } })
      run(0.05)
      const props = { ...u.props, firmwareData: Buffer.concat([elf, Buffer.from([0])]).toString("base64") }
      loop.setDoc({ ...doc, objects: doc.objects.map((o) => (o.id === u.id ? { ...o, props } : o)) })
      expect(ledStr(run(0.1))).toBe("●○○○")
    })
  })

  it("runs from the module's USB, is dead without it, and runs from the board's USB with SW1 at 5Vin", () => {
    const { loop, run } = started(doc)
    run(0.05)
    loop.setParts({ [partKey(u.id, "USB")]: { on: false } })
    let snap = run(0.1)
    expect.soft(v(snap, "P23-1"), "USART1 USB out: 3V3 rail").toBeNear(3.3, 0.02)
    expect.soft(snap.mcus[u.id].running, "USART1 USB out: core running").toBe(true)

    loop.setParts({ [partKey(u.id, "MUSB")]: { on: false } })
    snap = run(0.1)
    expect.soft(v(snap, "P22-1"), "both USBs out: 5V rail").toBeNear(0, 0.05)
    expect.soft(v(snap, "P23-1"), "both USBs out: 3V3 rail").toBeNear(0, 0.05)
    expect.soft(snap.mcus[u.id].powered, "both USBs out: core powered").toBe(false)
    expect.soft(ledStr(snap), "both USBs out: LEDs").toBe("○○○○")

    loop.setParts({ [partKey(u.id, "USB")]: { on: true }, [partKey(u.id, "SW1")]: { on: false } })
    snap = run(0.3)
    expect.soft(v(snap, "P23-1"), "SW1 at 5Vin: 3V3 rail").toBeNear(3.3, 0.02)
    expect.soft(snap.mcus[u.id].running, "SW1 at 5Vin: core running").toBe(true)
    expect.soft(snap.mcus[u.id].backupKept, "SW1 at 5Vin: backup domain kept (VBAT on the jumper died with the rail)").toBe(false)
  })

  it("comes back on SW1 at 5Vin, S2 to the jack, the 5 V plug in, both USBs out", () => {
    const doc2 = lab1Board.build(GRID)
    const u2 = doc2.objects.find((o) => o.def === "open746i-c")!
    u2.props = { ...u2.props, firmware: "lab1-f746.elf", firmwareData: elf.toString("base64") }
    doc2.parts[partKey(u2.id, "DC")] = { on: true }
    doc2.parts[partKey(u2.id, "USB")] = { on: false }
    doc2.parts[partKey(u2.id, "MUSB")] = { on: false }
    doc2.parts[partKey(u2.id, "SW1")] = { on: false }
    doc2.parts[partKey(u2.id, "S2")] = { on: true }
    const loop2 = new SimLoop()
    loop2.setDoc(doc2)
    loop2.setParts(doc2.parts)
    loop2.setRunning(true)
    let t = 0
    loop2.advance(t)
    for (let i = 0; i < 5; i++) loop2.advance((t += 30))
    const s2 = loop2.snapshot()!
    expect.soft(s2.pinVoltage[pinKey(u2.id, "P23-1")], "3V3 rail from the jack").toBeNear(3.3, 0.02)
    expect.soft(s2.mcus[u2.id].halted, "halted").toBeFalsy()
    expect.soft(s2.mcus[u2.id].running, "core running").toBe(true)
    expect.soft(s2.parts[partKey(u2.id, "LED1")]?.on, "LED1").toBe(true)
  })
})

describe("open746 with a CR2032 on the VBAT pin through a power cut", () => {
  const doc3 = lab1Board.build(GRID)
  const u3 = doc3.objects.find((o) => o.def === "open746i-c")!
  u3.props = { ...u3.props, firmware: "lab1-f746.elf", firmwareData: elf.toString("base64") }
  const cell = { id: "cell", def: "battery", x: 30 * GRID, y: 60 * GRID, props: { chem: "li-mno2", cells: "1", capacity: "220 mAh" } }
  const gnd = { id: "g3", def: "ground", x: 34 * GRID, y: 66 * GRID, props: {} }
  doc3.objects.push(cell, gnd)
  connect(doc3, 
    { id: "w3", from: { object: cell.id, pin: "+" }, to: { object: u3.id, pin: "VBAT" } },
    { id: "w4", from: { object: gnd.id, pin: "GND" }, to: { object: u3.id, pin: "P24-1" } },
    { id: "w5", from: { object: cell.id, pin: "-" }, to: { object: gnd.id, pin: "GND" } },
  )
  const loop3 = new SimLoop()
  const off = { [partKey(u3.id, "VBATJ")]: { on: false } }
  let t = 0
  const ticks = (n: number) => {
    for (let i = 0; i < n; i++) loop3.advance((t += 30))
    return loop3.snapshot()!
  }

  it("keeps VBAT up, and the backup domain with it, while the core is off", () => {
    loop3.setDoc(doc3)
    loop3.setParts(off)
    loop3.setRunning(true)
    loop3.advance(t)
    expect.soft(ticks(3).pinVoltage[pinKey(u3.id, "VBAT")], "cell on VBAT").toBeNear(3.2, 0.2)

    loop3.setParts({ ...off, [partKey(u3.id, "MUSB")]: { on: false } })
    let s3 = ticks(3)
    expect.soft(s3.mcus[u3.id].powered, "power out: core powered").toBe(false)
    expect.soft(s3.pinVoltage[pinKey(u3.id, "VBAT")], "power out: VBAT").toBeNear(3.2, 0.2)

    loop3.setParts(off)
    s3 = ticks(5)
    expect.soft(s3.mcus[u3.id].running, "power back: core running").toBe(true)
    expect.soft(s3.mcus[u3.id].backupKept, "power back: backup domain kept").toBe(true)
  })
})
