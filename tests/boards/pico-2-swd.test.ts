import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"

const GP0 = "J0-1"
const GP2 = "J0-4"
const GP3 = "J0-5"
const GND = "J0-3"
const SWCLK = "J2-1"
const SWD_GND = "J2-2"
const SWDIO = "J2-3"

const firmware = (name: string) => ({ firmware: name, firmwareData: readFileSync(join(import.meta.dirname, "../data/pico2", name)).toString("base64") })

const SAID = /^DPIDR 4c013477\r\ndebug module version 2\r\nhalted\r\npc ([0-9a-f]{8})\r\nword at 20000100 ([0-9a-f]{8})\r\nresumed\r\n$/

describe("pico 2 on its debug pins", () => {
  it("is halted, read and let go on by another one that bit-bangs SWD from GP2 and GP3 (RP2350 datasheet, 3.5)", () => {
    const b = builder(GRID)
    const probe = b.place("pico-2", 0, 0, firmware("swd_probe.bin"))
    const target = b.place("pico-2", 40, 0, firmware("blink.bin"))
    const terminal = b.place("serial-terminal", -30, 0, { baud: "115200" })
    b.wire(probe, GP2, target, SWCLK)
    b.wire(probe, GP3, target, SWDIO)
    b.wire(probe, GND, target, SWD_GND)
    b.wire(probe, GP0, terminal, "RX")
    const loop = new SimLoop()
    loop.setDoc(b.doc)
    loop.setParts(b.doc.parts)
    loop.setRunning(true)
    loop.advance(0)
    let heard = ""
    let lit = false
    const changes: { at: number; heard: string }[] = []
    for (let clock = 10; clock <= 2600; clock += 10) {
      loop.advance(clock)
      const s = loop.snapshot()!
      for (const c of s.serial?.[terminal.id] ?? []) if (c.kind === "rx") heard += new TextDecoder().decode(Uint8Array.from(c.bytes))
      if (!!s.parts[partKey(target.id, "LED")]?.on === lit) continue
      lit = !lit
      changes.push({ at: s.time, heard })
    }
    expect(heard).toMatch(SAID)
    const [, pc, memory] = SAID.exec(heard)!
    const image = readFileSync(join(import.meta.dirname, "../data/pico2/blink.bin"))
    expect.soft(image.readUInt32LE(parseInt(pc, 16) - 0x10000000 - 4), "h3.block, on which the SDK sleeps").toBe(0x00002033)
    expect.soft(image.indexOf(Buffer.from(memory, "hex").reverse()), "the word start-up code copied from flash").toBeGreaterThan(0)
    const [before, during, after] = [(h: string) => !h.includes("halted"), (h: string) => h.includes("halted") && !h.includes("resumed"), (h: string) => h.includes("resumed")].map((when) => changes.filter((c) => when(c.heard)))
    expect.soft([before.length, during.length], "blinks, then stands").toEqual([2, 0])
    expect.soft(after.length).toBeGreaterThanOrEqual(4)
    after.slice(2).forEach((c, n) => expect.soft(c.at - after[n].at, "on to on, off to off").toBeNear(0.5, 0.03))
    expect.soft(loop.snapshot()!.damage).toEqual({})
  }, 30_000)
})
