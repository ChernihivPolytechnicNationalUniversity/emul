/**
 * The 7" LCD on the Open746I-C through the whole chain: Waveshare's display demo brings the
 * SDRAM up over the FMC, clears the panel with the DMA2D and writes text into the framebuffer
 * that the LTDC scans out to the panel docked on P15; the backlight draws from 5 V once the
 * firmware raises BL. Then the GT911 touch test: reset and id over bit-banged I²C, a press
 * on the glass reported to the firmware and drawn back as crosshairs.
 */
import { beforeAll, describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { cubeDemo, lcdDemo, touchDemo } from "@/schematic/examples"
import { partKey, pinKey, type PartState } from "@/schematic/types"
import type { Gt911Snapshot } from "@/sim/digital"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { EYE_SETTLED } from "../lib/eye"
import { exampleBase64 } from "../lib/firmware"

/** Colour histogram of a frame: the most common RGB triples and the count of each. */
function colours(frame: Uint8ClampedArray, width: number, height: number, region?: { x: number; y: number; w: number; h: number }) {
  const hist = new Map<string, number>()
  const r = region ?? { x: 0, y: 0, w: width, h: height }
  for (let y = r.y; y < r.y + r.h; y++)
    for (let x = r.x; x < r.x + r.w; x++) {
      const i = (y * width + x) * 4
      const k = `${frame[i]},${frame[i + 1]},${frame[i + 2]}`
      hist.set(k, (hist.get(k) ?? 0) + 1)
    }
  return [...hist.entries()].sort((a, b) => b[1] - a[1])
}

function session(build: typeof lcdDemo, elf: string) {
  const doc = build.build(GRID)
  const u = doc.objects.find((o) => o.def === "open746i-c")!
  const lcd = doc.objects.find((o) => o.def === "lcd7-f")!
  u.props = { ...u.props, firmware: elf, firmwareData: exampleBase64(elf) }
  const loop = new SimLoop()
  let clock = 0
  let frame: Uint8ClampedArray | null = null
  let snap: Snapshot | null = null
  const start = () => {
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(clock)
  }
  const run = (seconds: number) => {
    const end = clock + seconds * 1000
    while (clock < end) {
      clock = Math.min(end, clock + 30)
      loop.advance(clock)
      snap = loop.snapshot()!
      const d = snap.displays[lcd.id]
      if (d?.frame) frame = new Uint8ClampedArray(d.frame)
    }
    return snap!
  }
  return { doc, u, lcd, loop, start, run, frame: () => frame! }
}

describe("7-inch LCD display demo: SDRAM, DMA2D clear, text through the LTDC", () => {
  const s = session(lcdDemo, "open746-lcd.elf")
  let snap: Snapshot
  let first: Uint8ClampedArray
  beforeAll(() => {
    s.start()
    snap = s.run(0.3)
    first = s.frame()
  })

  it("runs the core at 200 MHz from the 8 MHz crystal", () => {
    const st = snap.mcus[s.u.id]
    expect(st.halted, "halted").toBeFalsy()
    expect(st.running, "core running").toBe(true)
    expect(st.sysclk, "SYSCLK").toBe(200e6)
  })

  it("touches nothing unmodelled but the DMA FIFO", () => {
    expect(snap.mcus[s.u.id].unmodelled.map((x) => x.block).join(", ")).toBe("DMA2 FIFO mode")
  })

  it("locks the panel", () => expect(snap.displays[s.lcd.id].status).toBe("ok"))

  it("draws blue text on a red background", () => {
    const top = colours(first, 1024, 600)
    expect.soft(top[0][0], "background").toBe("255,0,0")
    expect.soft(top[0][1], "red pixels").toBeGreaterThan(600000)
    expect.soft(top[1]?.[0] ?? "none", "text colour").toBe("0,0,255")
    expect.soft(top[1]?.[1] ?? 0, "blue pixels of the four lines").toBeNear(4986, 200)
  })

  it("puts text on line 1 and leaves the lower half plain red", () => {
    expect.soft(colours(first, 1024, 600, { x: 0, y: 24, w: 500, h: 24 }).some(([c]) => c === "0,0,255"), "line 1 has text").toBe(true)
    expect.soft(colours(first, 1024, 600, { x: 0, y: 300, w: 1024, h: 300 }).length, "colours in the lower half").toBe(1)
  })

  it("powers the backlight and logic from the board's 3.3 V", () => {
    expect.soft(snap.parts[partKey(s.lcd.id, "BL")]?.level ?? 0, "backlight").toBeNear(1, 0.05)
    expect.soft(snap.pinVoltage[pinKey(s.lcd.id, "4")], "LCD 3V3 pin").toBeNear(3.3, 0.05)
    expect.soft(Math.abs(snap.pinCurrent[pinKey(s.lcd.id, "4")]), "LCD 3.3 V draw (A)").toBeNear(0.35, 0.04)
  })

  it("resends no unchanged picture, goes dark with the module's USB unplugged, restarts when it is back", () => {
    const usb = (on: boolean) => s.loop.setParts({ ...s.doc.parts, [partKey(s.u.id, "MUSB")]: { on }, [partKey(s.u.id, "BOOT")]: { on: false } })
    expect.soft(s.run(0.1).displays[s.lcd.id].frame, "nothing changed: no new frame").toBeNull()
    usb(false)
    expect.soft(s.run(0.1).displays[s.lcd.id].status, "unplugged: dark, not 'no signal'").toBe("off")
    expect.soft(s.run(EYE_SETTLED).parts[partKey(s.lcd.id, "BL")]?.level ?? 0, "backlight, once the eye lets go of it: under one grey level").toBeLessThan(1 / 255)
    usb(true)
    expect.soft(s.run(0.4).displays[s.lcd.id].status, "plugged back").toBe("ok")
    expect.soft(colours(s.frame(), 1024, 600)[0][0], "plugged back: background").toBe("255,0,0")
  })
})

describe("7-inch LCD touch test: GT911 reset and id, a press drawn as crosshairs", () => {
  const s = session(touchDemo, "open746-touch.elf")
  const term = s.doc.objects.find((o) => o.def === "serial-terminal")!
  const gt = (snap: Snapshot) => snap.digital[s.lcd.id] as Gt911Snapshot
  let snap: Snapshot
  beforeAll(() => {
    s.start()
    snap = s.run(2.2)
  })

  it("runs the core", () => {
    expect(snap.mcus[s.u.id].halted).toBeFalsy()
    expect(snap.mcus[s.u.id].running).toBe(true)
  })

  it("puts the GT911 at 0x5d after the reset sequence", () => expect(`0x${gt(snap).address.toString(16)}`).toBe("0x5d"))

  it("reads the id over I²C and prints it on USART1", () => {
    const text = snap.terminals[term.id]?.text ?? ""
    expect.soft(text).toMatch(/TouchPad_ID:9,1,1/)
    expect.soft(text).toMatch(/FirmwareVersion:1060/)
  })

  it("clears the panel to white, draws a press as crosshairs, erases them on release and draws the next", () => {
    const WHITE = "255,255,255"
    const touch = (state: PartState) => s.loop.setParts({ ...s.doc.parts, [partKey(s.lcd.id, "PANEL")]: state })
    const along = (region: { x: number; y: number; w: number; h: number }) => colours(s.frame(), 1024, 600, region)[0]
    const checkLine = (what: string, [colour, pixels]: [string, number], least: number) => {
      expect.soft(colour, what).not.toBe(WHITE)
      expect.soft(pixels, what).toBeGreaterThanOrEqual(least)
    }
    expect.soft(snap.displays[s.lcd.id].status).toBe("ok")
    expect.soft(colours(s.frame(), 1024, 600)[0][0], "before any press").toBe(WHITE)

    touch({ pressed: true, x: 500, y: 300 })
    const { reads } = gt(s.run(0.3))
    expect.soft(reads, "reported at ~100 Hz while the finger is down").toBeNear(30, 5)
    checkLine("x = 500", along({ x: 500, y: 0, w: 1, h: 600 }), 590)
    checkLine("y = 300", along({ x: 0, y: 300, w: 1024, h: 1 }), 1000)
    expect.soft(along({ x: 100, y: 100, w: 300, h: 150 })[0], "rest of the panel").toBe(WHITE)

    touch({ pressed: false })
    const released = gt(s.run(0.2))
    expect.soft(released.touches, "touches after release").toEqual([])
    expect.soft(released.ready, "release report (zero points) taken by the firmware").toBeFalsy()
    expect.soft(along({ x: 500, y: 0, w: 1, h: 600 })[0], "crosshairs erased").toBe(WHITE)

    // The zero-length read of the release report must not have hung the bus.
    touch({ pressed: true, x: 200, y: 100 })
    s.run(0.3)
    checkLine("a second press, x = 200", along({ x: 200, y: 0, w: 1, h: 600 }), 590)
  })
})

describe("7-inch LCD cube demo: double-buffered SDRAM framebuffers", () => {
  const s = session(cubeDemo, "open746-cube.elf")
  let snap: Snapshot
  let f1: Uint8ClampedArray
  beforeAll(() => {
    s.start()
    snap = s.run(0.5)
    f1 = s.frame()
  })

  it("runs the core and locks the panel", () => {
    expect(snap.mcus[s.u.id].halted).toBeFalsy()
    expect(snap.mcus[s.u.id].running).toBe(true)
    expect(snap.displays[s.lcd.id].status).toBe("ok")
  })

  it("draws a shaded, textured cube over 10–40 % of a dark blue-black panel", () => {
    const top = colours(f1, 1024, 600)
    expect.soft(top[0][0], "background").toBe("8,8,16")
    expect.soft(top[0][1], "background pixels").toBeLessThan(553000)
    expect.soft(top[0][1], "background pixels").toBeGreaterThan(370000)
    expect.soft(top.length, "texture colours (RGB565, shaded)").toBeGreaterThan(300)
  })

  it("turns the cube", () => {
    s.run(0.5)
    const f2 = s.frame()
    let differ = 0
    for (let i = 0; i < f1.length; i += 4) if (f1[i] !== f2[i] || f1[i + 1] !== f2[i + 1] || f1[i + 2] !== f2[i + 2]) differ++
    expect(differ).toBeGreaterThan(20000)
  })
})
