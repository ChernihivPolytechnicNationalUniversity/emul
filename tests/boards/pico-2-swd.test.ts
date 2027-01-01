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

const data = (path: string) => readFileSync(join(import.meta.dirname, "../data", path))
const firmware = (path: string) => ({ firmware: path.split("/")[1], firmwareData: data(path).toString("base64") })

/** Runs a Pico 2 with the probe's program wired to the debug pins of another; what it says and when the other's LED changes. */
function probed(target: string | null, ms: number) {
  const b = builder(GRID)
  const probe = b.place("pico-2", 0, 0, firmware("pico2/swd_probe.bin"))
  const other = b.place("pico-2", 40, 0, target ? firmware(target) : {})
  const terminal = b.place("serial-terminal", -30, 0, { baud: "115200" })
  b.wire(probe, GP2, other, SWCLK)
  b.wire(probe, GP3, other, SWDIO)
  b.wire(probe, GND, other, SWD_GND)
  b.wire(probe, GP0, terminal, "RX")
  const loop = new SimLoop()
  loop.setDoc(b.doc)
  loop.setParts(b.doc.parts)
  loop.setRunning(true)
  loop.advance(0)
  let heard = ""
  let lit = false
  const changes: { at: number; heard: string }[] = []
  for (let clock = 10; clock <= ms; clock += 10) {
    loop.advance(clock)
    const s = loop.snapshot()!
    for (const c of s.serial?.[terminal.id] ?? []) if (c.kind === "rx") heard += new TextDecoder().decode(Uint8Array.from(c.bytes))
    if (!!s.parts[partKey(other.id, "LED")]?.on === lit) continue
    lit = !lit
    changes.push({ at: s.time, heard })
  }
  expect.soft(loop.snapshot()!.damage).toEqual({})
  return { heard, changes }
}
type Changes = ReturnType<typeof probed>["changes"]
const evenly = (changes: Changes, period: number, within: number) => changes.slice(2).forEach((c, n) => expect.soft(c.at - changes[n].at, "on to on, off to off").toBeNear(period, within))
const between = (changes: Changes, from: string, to: string) => changes.filter((c) => c.heard.includes(from) && !c.heard.includes(to))

/** SUBS takes one cycle and a taken branch two; the chip starts on its ring oscillator (RP2350 datasheet, 3.7.4.9 and 8.3). */
const CYCLES_PER_PASS = 3
const RING_OSCILLATOR = 11e6

const SAID = /^DPIDR 4c013477\r\ndebug module version 2\r\nhalted\r\npc ([0-9a-f]{8})\r\nword at 20000100 ([0-9a-f]{8})\r\nresumed\r\n$/
const SAID_OF_ARM = /^DPIDR 4c013477\r\ncpuid 411fd210\r\nhalted\r\npc ([0-9a-f]{8})\r\nword at 20000100 ([0-9a-f]{8})\r\nresumed\r\nreset, pc 0000([0-7][0-9a-f]{3})\r\nlet go\r\n$/

describe("pico 2 on its debug pins", () => {
  it("is halted, read and let go on by another one that bit-bangs SWD from GP2 and GP3 (RP2350 datasheet, 3.5)", () => {
    const { heard, changes } = probed("pico2/blink.bin", 2600)
    expect(heard).toMatch(SAID)
    const [, pc, memory] = SAID.exec(heard)!
    const image = data("pico2/blink.bin")
    expect.soft(image.readUInt32LE(parseInt(pc, 16) - 0x10000000 - 4), "h3.block, on which the SDK sleeps").toBe(0x00002033)
    expect.soft(image.indexOf(Buffer.from(memory, "hex").reverse()), "the word start-up code copied from flash").toBeGreaterThan(0)
    expect.soft([changes.filter((c) => !c.heard.includes("halted")).length, between(changes, "halted", "resumed").length], "blinks, then stands").toEqual([2, 0])
    const after = between(changes, "resumed", "never")
    expect.soft(after.length).toBeGreaterThanOrEqual(4)
    evenly(after, 0.5, 0.03)
  }, 30_000)

  it("gives its Arm cores to the same probe, which also stops them at a reset (RP2350 datasheet, 3.5.2 and 3.7.5)", () => {
    const { heard, changes } = probed("pico2-arm/blink.uf2", 4400)
    expect(heard).toMatch(SAID_OF_ARM)
    const [, pc, memory] = SAID_OF_ARM.exec(heard)!
    const uf2 = data("pico2-arm/blink.uf2")
    const blocks = Array.from({ length: uf2.length / 512 }, (_, n) => uf2.subarray(512 * n, 512 * (n + 1))).filter((b) => b.readUInt32LE(12) < 0x10100000)
    const image = Buffer.concat(blocks.map((b) => b.subarray(32, 288)))
    expect.soft(image.readUInt16LE(parseInt(pc, 16) - 0x10000000 - 2), "WFE, on which the SDK sleeps").toBe(0xbf20)
    expect.soft(image.indexOf(Buffer.from(memory, "hex").reverse()), "the word start-up code copied from flash").toBeGreaterThan(0)
    expect.soft(between(changes, "halted", "resumed"), "stands").toEqual([])
    const resumed = between(changes, "resumed", "reset")
    const started = between(changes, "let go", "never")
    expect.soft([resumed.length, started.length].map((n) => n >= 3), "blinks after both").toEqual([true, true])
    for (const part of [resumed, started]) evenly(part, 0.5, 0.03)
  }, 30_000)

  it("answers with an empty flash and blinks by code the probe puts in its SRAM (RP2350 datasheet, 3.5 and 5.2.2)", () => {
    const { heard, changes } = probed(null, 1600)
    expect(heard).toMatch(/^DPIDR 4c013477\r\ncpuid 411fd210\r\nhalted\r\npc 0000[0-7][0-9a-f]{3}\r\nword at 20000100 00000000\r\nblinks from RAM\r\n$/)
    expect.soft(changes.length).toBeGreaterThan(5)
    evenly(changes, 2 * ((400_000 * CYCLES_PER_PASS) / RING_OSCILLATOR), 0.03)
  }, 30_000)
})
