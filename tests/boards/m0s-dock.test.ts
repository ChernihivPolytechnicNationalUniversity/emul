import { describe, expect, it } from "vitest"
import { boardBench } from "../lib/board-bench"

const V33 = "J2-2"
const V5 = "J3-2"
const GND = "J3-1"
const LAMPS = ["IO27", "IO28"]

const bench = (image?: string) => boardBench("m0s-dock", "m0s", image)

describe("sipeed m0s dock", () => {
  it("makes 3.32 V of 5 V from the cable or J3, and lights D3 with it (M0S Dock schematic 1.0, U1, R3, R5 and D3)", () => {
    const cable = bench()
    const header = bench()
    const source = header.place("dc-source", 30, 0, { value: "5 V" })
    header.wire(source, "+", header.board, V5)
    header.wire(source, "-", header.board, GND)
    header.set("USB", { on: false })
    const dark = bench()
    dark.set("USB", { on: false })
    for (const [feed, b, volts] of [["the cable", cable, 3.32], ["J3", header, 3.32], ["nothing", dark, 0]] as const) {
      b.start()
      b.run(0.2)
      expect.soft(b.volts(V33), feed).toBeNear(volts, 0.05)
      expect.soft(b.lit("PWR"), feed).toBe(volts > 0)
    }
  })

  it("lights D4 and D5 when low, and tells the program of BOOT, on R and T at 2 Mbaud (M0S Dock schematic 1.0, K1, J4)", () => {
    const b = bench("m0s_blink.bin")
    const terminal = b.place("serial-terminal", 30, 0, { baud: "2000000" })
    b.wire(b.board, "J4-3", terminal, "RX")
    b.wire(b.board, "J4-2", terminal, "TX")
    b.start()
    let said = ""
    let before: string[] = []
    const rises: { lamp: string; at: number }[] = []
    const watch = () => {
      const { serial, time } = b.loop.snapshot()!
      for (const c of serial?.[terminal.id] ?? []) if (c.kind === "rx") said += new TextDecoder().decode(Uint8Array.from(c.bytes))
      const now = LAMPS.filter((lamp) => b.lit(lamp))
      rises.push(...now.filter((lamp) => !before.includes(lamp)).map((lamp) => ({ lamp, at: time })))
      before = now
    }
    b.run(0.5, watch)
    b.set("BOOT", { pressed: true })
    b.run(1.8, watch)
    expect(said.match(/LED27=\w+ LED28=\w+ BOOT=\d/g)?.slice(0, 5)).toEqual([
      "LED27=on LED28=off BOOT=0",
      "LED27=off LED28=on BOOT=0",
      "LED27=on LED28=off BOOT=1",
      "LED27=off LED28=on BOOT=1",
      "LED27=on LED28=off BOOT=1",
    ])
    expect(rises.map(({ lamp }) => lamp)).toEqual(["IO27", "IO28", "IO27", "IO28", "IO27"])
    for (const [i, gap] of [0.25, 0.75, 0.25, 0.75].entries()) expect.soft(rises[i + 1].at - rises[i].at, `change ${i + 1}`).toBeNear(gap, 0.02)
    expect(b.problems()).toEqual([])
  })

  it("runs the program unless BOOT is held as the power comes back (BL616 datasheet 2.5, table 2.3)", () => {
    const b = bench("m0s_blink.bin")
    b.start()
    b.run(0.1)
    for (const held of [true, false]) {
      b.set("USB", { on: false })
      b.set("BOOT", { pressed: held })
      b.run(1)
      b.set("USB", { on: true })
      let lit = false
      b.run(0.6, () => (lit ||= LAMPS.some((lamp) => b.lit(lamp))))
      expect.soft(b.lit("PWR"), `power, BOOT ${held}`).toBe(true)
      expect.soft(lit, `lamps, BOOT ${held}`).toBe(!held)
    }
  })
})
