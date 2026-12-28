/** @module-tag needs-pic */
/**
 * The PIC16 core and SoC on every firmware/pic/build/*.hex: C built with SDCC (pic14) for the
 * PIC16F648A, run from its own configuration word. The results the program leaves at 0A0h must
 * match those of gpsim, an independent simulator (build/*.gpsim). The host build of the same C is no
 * reference: SDCC 4.4.0 gets variable shifts and signed compares wrong. Build with `pnpm firmware-pic`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { PIC16F648A } from "@/mcu/pic/chip"
import { createPic } from "@/mcu/pic/parts"
import { FIRMWARE, buffer } from "../lib/firmware"

const BUILD = join(FIRMWARE, "pic", "build")
const RESULTS = 0xa0
const hexes = existsSync(BUILD) ? readdirSync(BUILD).filter((f) => f.endsWith(".hex")).sort() : []

describe("PIC16 core against gpsim", () => {
  it("has firmware/pic/build populated", () => {
    expect(hexes, `${BUILD} has no .hex images — build them with \`pnpm firmware-pic\``).not.toHaveLength(0)
  })

  it.each(hexes)("%s leaves gpsim's results", (file) => {
    const test = file.replace(/\.hex$/, "")
    const lines = readFileSync(join(BUILD, `${test}.gpsim`), "utf8").matchAll(/^(\d+) ([0-9a-f]{8})$/gm)
    const expected = new Map([...lines].map(([, i, v]) => [Number(i), parseInt(v, 16)]))
    const m = createPic(PIC16F648A)
    m.load(buffer(readFileSync(join(BUILD, file))), file)
    // The image carries its configuration word: INTOSC, no WDT, no PWRT, MCLR on, no BOR, no LVP.
    expect(m.config).toBe(0x3f38)
    const word = (i: number) => {
      let v = 0
      for (let b = 3; b >= 0; b--) v = (v << 8) | m.peekFile(RESULTS + i * 4 + b)
      return v >>> 0
    }
    let t = 0
    while (t < 120 && (word(0) & 0xffffff00) >>> 0 !== 0xc0ffee00) {
      t += 0.5
      expect(m.runUntil(t), m.cpu.halted?.message).toBe(true)
    }
    expect((word(0) & 0xffffff00) >>> 0, `no result header after ${t} s (pc 0x${m.cpu.pc.toString(16)})`).toBe(0xc0ffee00)
    expect.soft(word(0) & 0xff, "results written").toBe(expected.size)
    expect.soft(new Map([...expected.keys()].map((i) => [i, word(i)])), "results against gpsim").toEqual(expected)
    expect.soft([...m.unmodelled.keys()], "unmodelled blocks touched").toEqual([])
  })
})
