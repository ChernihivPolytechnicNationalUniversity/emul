import { readFile } from "node:fs/promises"
import { chromium, type Browser, type Locator, type Page } from "playwright"
import { preview, type PreviewServer } from "vite"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"

let app: PreviewServer
let browser: Browser
let page: Page
let graph: Locator

const press = (name: string) => graph.getByRole("button", { name, exact: true }).click()
const notes = () => graph.locator("[data-slot=graph-notes]").allInnerTexts()

/** The example from the menu, with the Graph tab open. */
async function open(example: string) {
  for (const item of ["File", "Examples", example]) await page.getByRole("menuitem", { name: new RegExp(`^${item}`) }).click()
  await expect.poll(() => page.title()).toBe(`${example} – εmul`)
  await simulate("Graph")
}

/** What the Simulate menu has under this name, switched. */
async function simulate(name: string) {
  await page.getByRole("menuitem", { name: "Simulate" }).click()
  await page.getByRole("menuitemcheckbox", { name: new RegExp(`^${name}`) }).click()
  await page.keyboard.press("Escape")
}

/** The curves from power-on to `end`, as the CSV has them. */
async function calculated(end: string) {
  await graph.getByRole("textbox", { name: "End time" }).fill(end)
  await graph.getByRole("textbox", { name: "End time" }).press("Enter")
  const { head, points } = await exported()
  return { head, points, /** When the first curve jumps up by more than 2 V. */ rises: points.filter(([t, volts], i) => i > 0 && points[i - 1][0] === t && volts - points[i - 1][1] > 2).map(([t]) => t) }
}

/** The CSV of the run under way, once it is over. */
async function exported() {
  const csv = graph.getByRole("button", { name: "Export CSV", exact: true })
  await expect.poll(() => csv.isEnabled(), { timeout: 40_000, message: "the run is over and has curves" }).toBe(true)
  const download = page.waitForEvent("download")
  await csv.click()
  const [head, ...rows] = (await readFile(await (await download).path(), "utf8")).trim().split("\n")
  return { head, points: rows.map((row) => row.split(",").map(Number)) }
}

describe("the graph in the built app", () => {
  beforeAll(async () => {
    app = await preview({ logLevel: "error", preview: { proxy: {} } })
    browser = await chromium.launch()
  })
  afterAll(async () => {
    await browser?.close()
    await app?.close()
  })
  beforeEach(async () => {
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(10_000)
    graph = page.locator("[data-slot=graph]")
    await page.goto(app.resolvedUrls!.local[0])
    await page.getByRole("button", { name: "Pause", exact: true }).waitFor()
  })
  afterEach(() => page.close())

  it("runs the signal generator's firmware: 1 kHz on D13, its edges upright in the CSV, Ohm's law in R1", async () => {
    await open("Nucleo signal generator")
    // R1 is D13's load, 1 kΩ to ground.
    const r1 = await page.locator("[data-body]").filter({ has: page.getByText("R1", { exact: true }) }).getAttribute("data-body")
    const pin = page.locator(`[data-object="${r1}"][data-pin="1"]`).locator("circle").last()
    await press("Voltage")
    await pin.click()
    await press("Current")
    await pin.click()

    const { head, points, rises } = await calculated("20 ms")
    expect(head).toBe("t (s),R1.1 → ground (V),I into R1.1 (A)")
    expect(points.at(-1)![0]).toBeCloseTo(20e-3, 9)
    for (const [t, volts, amps] of points) expect(Math.abs(volts - amps * 1000), `at ${t} s`).toBeLessThan(1e-5)
    expect(rises.length).toBeGreaterThan(5)
    expect((rises.length - 1) / (rises.at(-1)! - rises[0])).toBeCloseTo(1000, -1)

    // The code panel fetches the program once more, with its debug information.
    let fetched = () => {}
    const wanted = new Promise<void>((done) => (fetched = done))
    await page.route(/\.elf$/, (route) => wanted.then(() => route.continue()))
    await page.getByRole("menuitem", { name: "View" }).click()
    await page.getByRole("menuitemcheckbox", { name: /^Code/ }).click()
    const coming = page.locator("[data-slot=debug-image]")
    await coming.waitFor()
    fetched()
    await coming.waitFor({ state: "detached" })
    expect(await notes(), "that is the circuit of the run still").toEqual([])
  })

  it("runs a NodeMCU: a servo's pulse every 20 ms, and a word that it has no Wi-Fi", async () => {
    await open("NodeMCU servo knob")
    await press("Voltage")
    // The servo's, the only pin of that name there.
    await page.locator('[data-object][data-pin="SIG"]').locator("circle").last().click()

    const { rises } = await calculated("400 ms")
    expect(rises.length).toBeGreaterThan(5)
    expect((rises.at(-1)! - rises[0]) / (rises.length - 1)).toBeCloseTo(20e-3, 5)
    expect(await notes()).toEqual(["A run has no Wi-Fi: U1 finds no network."])
  })

  it("sweeps a wiper from end to end in a DC analysis, the Nano held as its firmware has it", async () => {
    await open("Arduino Nano dimmer")
    await press("Voltage")
    await page.locator('[data-object][data-pin="W"]').locator("circle").last().click()
    await press("DC sweep")
    await graph.getByRole("combobox", { name: "Swept setting" }).click()
    await page.getByRole("option", { name: "RV1 wiper position", exact: true }).click()
    await expect.poll(() => page.getByText(/^\d+\.\d{3} s$/).first().innerText(), { message: "the bench has run" }).not.toBe("0.000 s")
    await press("Run")

    const { head, points } = await exported()
    expect(head).toBe("RV1 wiper position,RV1.W → ground (V)")
    expect(points).toHaveLength(501)
    // The track's first end is on 5V, its other one on ground.
    const [start, rail] = points[0]
    expect([start, points.at(-1)![0]]).toEqual([0, 1])
    expect(rail).toBeGreaterThan(4.4)
    for (const [at, volts] of points) expect(Math.abs(volts - (1 - at) * rail), `at ${at}`).toBeLessThan(0.01)
    expect(await notes()).toEqual([expect.stringMatching(/^U1 and TERM1 are held as they were at \d+\.\d{3} s\.$/)])

    await simulate("DC operating point")
    await page.getByRole("button", { name: "Pause", exact: true }).waitFor({ state: "detached" })
    const labels = async () => (await page.locator("[data-slot=net-voltages] text").allTextContents()).map(Number.parseFloat)
    await expect.poll(async () => (await labels()).some((volts) => Math.abs(volts - rail / 2) < 0.02), { message: "A0 with the wiper in the middle, on the drawing" }).toBe(true)
  })

  it("has an amplifier's ten times and half turn in an AC analysis, up to the corner its op amp leaves", async () => {
    await open("Op amp inverting amplifier")
    await press("Voltage")
    await page.locator('[data-object][data-pin="OUT"]').locator("circle").last().click()
    await press("AC")
    await press("Run")

    const { head, points } = await exported()
    expect(head).toBe("Frequency (Hz),U1.OUT → ground (dB),U1.OUT → ground (°)")
    expect([points[0][0], points.at(-1)![0]]).toEqual([10, 1e6])
    // 100 kΩ over 10 kΩ and the source's 50 Ω. The TL072's 3 MHz, of which its 323 Ω leave 97 % to the
    // load and the feedback, 9.17 kΩ together, reach to 265 kHz with that.
    const gain = 100 / 10.05
    const corner = (3e6 * 9.17) / (9.17 + 0.323) / (1 + gain)
    for (const [hz, decibels, degrees] of points) {
      expect(Math.abs(decibels - 20 * Math.log10(gain / Math.hypot(1, hz / corner))), `gain at ${hz} Hz`).toBeLessThan(0.02)
      expect(Math.abs(degrees - 180 + (Math.atan(hz / corner) * 180) / Math.PI), `phase at ${hz} Hz`).toBeLessThan(0.5)
    }
    expect(await notes()).toEqual([])
  })
})
