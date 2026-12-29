import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { e407Blink, e407Display } from "@/schematic/examples/discovery"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type PartState } from "@/schematic/types"
import { HCSR04_TARGET } from "@/sim/hcsr04"
import { FIRMWARE } from "../lib/firmware"
import { networkBench } from "../lib/network-bench"
import { started } from "../lib/run-bench"
import { periods, startingProject } from "../lib/starting-project"

const ID = "olimex-stm32-e407"

function bench(parts: Record<string, PartState> = {}, props: Record<string, string> = {}, wire?: (b: ReturnType<typeof builder>, id: ReturnType<ReturnType<typeof builder>["place"]>) => void) {
  const b = builder(GRID)
  const u = b.place(ID, 0, 0, props)
  for (const [part, state] of Object.entries(parts)) b.doc.parts[partKey(u.id, part)] = state
  wire?.(b, u)
  const { run } = started(b.doc)
  const snap = run(0.4)
  return { snap, volts: (pin: string) => snap.pinVoltage[pinKey(u.id, pin)] }
}

const supply = (volts: string, pin: string) => (b: ReturnType<typeof builder>, u: ReturnType<ReturnType<typeof builder>["place"]>) => {
  const g = b.place("ground", 60, 20)
  const v = b.place("dc-source", 60, 0, { value: volts, rint: "0.1 Ω" })
  b.wire(v, "+", u, pin)
  b.wire(v, "-", g, "GND")
  b.wire(g, "GND", u, "CON1-5")
}

describe("olimex-e407 power", () => {
  it("makes 5.2 V and 3.32 V from the 12 V jack (schematic Rev. F: R80/R86, R91/R92)", () => {
    const { volts, snap } = bench()
    expect(volts("CON1-6")).toBeCloseTo(12, 1)
    expect(volts("PD-19")).toBeGreaterThan(5.15)
    expect(volts("PD-19")).toBeLessThan(5.21)
    expect(volts("PD-1")).toBeGreaterThan(3.28)
    expect(volts("PD-1")).toBeLessThan(3.33)
    expect(snap.damage).toEqual({})
  })
  it("runs from the USB port its PWR_SEL jumper names, and from no other", () => {
    const off = { DC: { on: false }, PWR_DC: { on: false } }
    expect(bench({ ...off, USB_OTG1: { on: true }, PWR_OTG1: { on: true } }).volts("PD-1")).toBeGreaterThan(3.25)
    expect(bench({ ...off, USB_OTG2: { on: true }, PWR_OTG2: { on: true } }).volts("PD-1")).toBeGreaterThan(3.25)
    expect(bench({ ...off, USB_OTG1: { on: true }, PWR_OTG2: { on: true } }).volts("PD-1")).toBeLessThan(0.5)
  })
  it("empties a USB socket's 47 µF through its SY6280 once the cable is out (datasheet Rev. 1.0E, p. 4: 120 Ω)", () => {
    const b = builder(GRID)
    const u = b.place(ID, 0, 0)
    const cable = (on: boolean) => ({ ...b.doc.parts, [partKey(u.id, "USB_OTG2")]: { on } })
    const { loop, run } = started(b.doc)
    const sensed = () => loop.snapshot()!.pinVoltage[pinKey(u.id, "PF-14")]
    loop.setParts(cable(true))
    run(0.2)
    expect(sensed()).toBeGreaterThan(3.2)
    loop.setParts(cable(false))
    run(0.05)
    expect(sensed()).toBeLessThan(0.1)
  })
  it("runs from a debugger's 5 V on JTAG pin 19 with PWR_SEL 3–4", () => {
    const { volts } = bench({ DC: { on: false }, PWR_DC: { on: false }, PWR_JTAG: { on: true } }, {}, supply("5 V", "JTAG-19"))
    expect(volts("PD-1")).toBeGreaterThan(3.25)
  })
  it("loses the 3.3 V rail when 3.3V_E is cut, and the converter past 30 V (MP1584 datasheet, p. 2)", () => {
    expect(bench({ "3.3V_E": { on: false } }).volts("PD-1")).toBeLessThan(0.5)
    expect(bench({}, { dcVolts: "36 V" }).volts("PD-19")).toBeLessThan(0.5)
  })
})

describe("olimex-e407 firmware", () => {
  const b = startingProject(e407Blink, ID)
  it("runs at 168 MHz from the 12 MHz crystal and blinks LED with a 1 s period", () => {
    const on = b.onsets("LED", 3.2)
    expect(on.length).toBeGreaterThanOrEqual(3)
    expect(b.status()).toMatchObject({ halted: null, sysclk: 168e6 })
    for (const p of periods(on.slice(1))) expect(p, `${p}`).toBeCloseTo(1, 1)
  })
  it("blinks every 200 ms while WKUP is held", () => {
    b.press("WKUP", true)
    const on = b.onsets("LED", 1.3)
    expect(on.length).toBeGreaterThanOrEqual(5)
    b.press("WKUP", false)
    for (const p of periods(on.slice(1))) expect(p, `${p}`).toBeCloseTo(0.2, 1)
  })
})

describe("olimex-e407 parking display", () => {
  it("puts itself on the network, the distance on its LCD and its page, and the page's text on the LCD", { timeout: 60_000 }, async () => {
    const doc = e407Display.build(GRID)
    const [u, sonar, lcd] = ["olimex-stm32-e407", "hc-sr04", "lcd-1602-i2c"].map((def) => doc.objects.find((o) => o.def === def)!)
    u.props = { ...u.props, firmwareData: readFileSync(join(FIRMWARE, "prebuilt", "e407-display.U1.elf")).toString("base64") }
    // As in the browser: a core starts in a worker and comes back for the parts on its pads, its PHY with it.
    const t = networkBench(doc, { workers: true })
    t.set(doc.network!)
    const address = () => t.network.wiredOf(u.id)?.ip
    const line = (from: number) => String.fromCharCode(...((t.loop.snapshot()?.digital[lcd.id] as { ddram: number[] } | undefined)?.ddram ?? []).slice(from, from + 16))
    const start: string[] = []
    await t.advance(6, () => {
      const now = line(0).trim().replace(/\.+$/, "")
      if (now !== start.at(-1)) start.push(now)
      return now === "Hello Emul"
    })
    expect(address(), "an address from the router").toMatch(/^192\.168\.1\./)
    for (const text of ["Boot", "Connect to LAN", address(), "Hello Emul"]) expect(start, start.join(" | ")).toContain(text)
    await t.page(address()!, "?t=50%25+off%2C+hello%21")
    const bars: number[] = []
    for (const cm of [300, 100, 15]) {
      t.loop.setParts({ ...doc.parts, [partKey(sonar.id, HCSR04_TARGET)]: { value: cm } })
      await t.advance(0.3)
      expect(Math.abs(parseFloat((await t.page(address()!)).split("<h1>")[1]) - cm), `${cm} cm on the page`).toBeLessThan(2)
      expect(Math.abs(parseInt(line(40)) - cm), `${cm} cm on the LCD`).toBeLessThan(2)
      bars.push([...line(40).slice(7)].reduce((sum, c) => sum + (c.charCodeAt(0) < 6 ? c.charCodeAt(0) : 0), 0))
    }
    expect(bars, "columns of the bar").toEqual([0, 22, 41])
    expect(line(0).trim()).toBe("50% off, hello!")
    t.loop.setPortLines(`${u.id}:USB_OTG1:0`, { open: true, dtr: true, rts: true })
    await t.advance(0.2)
    const log = t.loop.snapshot()!.ports[`${u.id}:USB_OTG1:0`]!.text
    for (const text of ["Olimex STM32-E407, 168 MHz", "LCD ready", "Link up, 100 Mbit/s full duplex", `Address ${address()} from DHCP`, "Page opened", 'LCD text "50% off, hello!"', "Distance 100"]) expect(log, log).toContain(text)
    expect(t.loop.snapshot()!.damage).toEqual({})
    t.close()
  })
})
