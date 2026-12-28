/** @module-tag slow */
/**
 * The PC's DTR and the Arduino auto-reset: on an Uno the 16U2's DTR goes through C5 (100 nF, while
 * the RESET-EN pads are joined) to RESET, on a Nano the FT232RL's DTR# through C4. A terminal app
 * that asserts DTR when it opens the port (the Arduino IDE's monitor does) pulls RESET low for about
 * a millisecond (100 nF into the 10 kΩ pull-up) and the sketch starts again. A port the PC has not
 * opened hears nothing.
 * Firmware: firmware/avr/examples/blink.c ("tick n" a second at 9600 baud from reset).
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { DEFAULT_TIMING, type TimingSettings } from "@/sim/timing"
import { exampleBase64 } from "../lib/firmware"

function uno(resetEn = true, def = "arduino-uno", timing: TimingSettings = DEFAULT_TIMING) {
  const { doc, place } = builder(GRID)
  const board = place(def, 10, 10, { firmware: "avr-blink.elf", firmwareData: exampleBase64("avr-blink.elf") })
  doc.parts[partKey(board.id, "USB")] = { on: true }
  doc.parts[partKey(board.id, "RESET-EN")] = { on: resetEn }
  const port = `${board.id}:VCP-RX`
  const loop = new SimLoop()
  loop.setTiming(timing)
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  let clock = 0
  loop.advance(0)
  const run = (seconds: number) => {
    const end = clock + seconds * 1000
    while (clock < end) {
      clock = Math.min(end, clock + 20)
      loop.advance(clock)
    }
    return loop.snapshot()!
  }
  loop.setPortFormat(port, 9600, "8N1")
  const text = () => loop.snapshot()!.ports[port]!.text
  const ticks = () => [...text().matchAll(/tick (\d+)/g)].map((m) => Number(m[1]))
  return { loop, port, run, text, ticks }
}

describe("the PC's DTR on an Arduino Uno", () => {
  it("a closed port hears nothing; opened without DTR it hears the sketch run on", () => {
    const b = uno()
    b.run(1.2)
    expect(b.text()).toBe("")
    b.loop.setPortLines(b.port, { open: true, dtr: false })
    b.run(2.1)
    const t = b.ticks()
    expect(t.length).toBeGreaterThanOrEqual(2)
    // Nothing restarted it: the count goes on from where the sketch had got to.
    expect(t[0]).toBeGreaterThanOrEqual(1)
    expect(b.loop.snapshot()!.ports[b.port]).toMatchObject({ open: true, dtr: false, resets: true })
  })

  it("opening with DTR asserted resets the board: the count starts again from 0", () => {
    const b = uno()
    b.run(2.2)
    b.loop.setPortLines(b.port, { open: true, dtr: true, rts: true })
    // The sketch prints "tick n" at the end of its n-th second from reset.
    b.run(2.3)
    expect(b.ticks().slice(0, 2)).toEqual([0, 1])
  })

  it("with the RESET-EN pads cut, DTR resets nothing", () => {
    const b = uno(false)
    b.run(2.2)
    b.loop.setPortLines(b.port, { open: true, dtr: true })
    b.run(2.3)
    expect(b.ticks()[0]).toBeGreaterThanOrEqual(2)
  })

  // Adaptive timing takes a bench at rest in steps far longer than RESET stays low.
  it.each<[string, TimingSettings]>([
    ["default", DEFAULT_TIMING],
    ["adaptive", { mode: "adaptive", precision: 1 }],
  ])("a DTR pulse (\"Reset board\") resets it while the port stays open: %s timing", (_, timing) => {
    const b = uno(true, "arduino-uno", timing)
    b.loop.setPortLines(b.port, { open: true, dtr: true })
    b.run(3.3)
    expect(b.ticks().at(-1)).toBeGreaterThanOrEqual(2)
    const before = b.ticks().length
    b.loop.pulseDtr(b.port)
    b.run(2.3)
    expect(b.ticks().slice(before)).toEqual([0, 1])
  })

  it("closing the port drops DTR and the stream stops", () => {
    const b = uno()
    b.loop.setPortLines(b.port, { open: true, dtr: true })
    b.run(1.5)
    b.loop.setPortLines(b.port, { open: false })
    const len = b.text().length
    expect(b.loop.snapshot()!.ports[b.port]).toMatchObject({ open: false, dtr: false, rts: false })
    b.run(2.1)
    expect(b.text().length).toBe(len)
  })

  it("notes what the PC did in the stream", () => {
    const b = uno()
    b.loop.setPortLines(b.port, { open: true, dtr: true })
    // The snapshot hands over what is new once: read the one the run ended with.
    const snap = b.run(0.05)
    const notes = (snap.serial[b.port] ?? []).filter((c) => c.kind === "note").map((c) => c.note)
    expect(notes).toEqual(["port opened · DTR on: the board resets"])
  })
})

describe("the PC's DTR on an Arduino Nano", () => {
  it("opening with DTR asserted resets it through C4 from the FT232RL's DTR#", () => {
    const b = uno(true, "arduino-nano")
    b.run(2.2)
    b.loop.setPortLines(b.port, { open: true, dtr: true })
    b.run(2.3)
    expect(b.ticks().slice(0, 2)).toEqual([0, 1])
    expect(b.loop.snapshot()!.ports[b.port]).toMatchObject({ chip: "FT232RL", resets: true })
  })
})
