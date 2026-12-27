import { readFile } from "node:fs/promises"
import { chromium, type Browser } from "playwright"
import { preview, type PreviewServer } from "vite"
import { afterAll, beforeAll, expect, it } from "vitest"

let app: PreviewServer
let browser: Browser

beforeAll(async () => {
  app = await preview({ logLevel: "error", preview: { proxy: {} } })
  browser = await chromium.launch()
})
afterAll(async () => {
  await browser?.close()
  await app?.close()
})

it("the graph runs the signal generator's firmware in its own worker: 1 kHz on D13, its edges upright in the CSV, and Ohm's law in R1", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(10_000)
  await page.goto(app.resolvedUrls!.local[0])
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor()
  for (const item of ["File", "Examples", "Nucleo signal generator"]) await page.getByRole("menuitem", { name: new RegExp(`^${item}`) }).click()
  await expect.poll(() => page.title()).toBe("Nucleo signal generator – εmul")
  await page.getByRole("menuitem", { name: "Simulate" }).click()
  await page.getByRole("menuitemcheckbox", { name: /^Transient graph/ }).click()
  await page.keyboard.press("Escape")

  const graph = page.locator("[data-slot=graph]")
  const press = (name: string) => graph.getByRole("button", { name, exact: true }).click()
  // R1 is D13's load, 1 kΩ to ground.
  const r1 = await page.locator("[data-body]").filter({ has: page.getByText("R1", { exact: true }) }).getAttribute("data-body")
  const pin = page.locator(`[data-object="${r1}"][data-pin="1"]`).locator("circle").last()
  await press("Voltage")
  await pin.click()
  await press("Current")
  await pin.click()
  await graph.getByRole("textbox", { name: "End time" }).fill("20 ms")
  await graph.getByRole("textbox", { name: "End time" }).press("Enter")
  const csv = graph.getByRole("button", { name: "Export CSV", exact: true })
  await expect.poll(() => csv.isEnabled(), { timeout: 40_000, message: "the run is over and has curves" }).toBe(true)
  const download = page.waitForEvent("download")
  await csv.click()

  const [head, ...rows] = (await readFile(await (await download).path(), "utf8")).trim().split("\n")
  expect(head).toBe("t (s),R1.1 → ground (V),I into R1.1 (A)")
  const points = rows.map((row) => row.split(",").map(Number))
  expect(points.at(-1)![0]).toBeCloseTo(20e-3, 9)
  for (const [t, volts, amps] of points) expect(Math.abs(volts - amps * 1000), `at ${t} s`).toBeLessThan(1e-5)
  const rises = points.filter(([t, volts], i) => i > 0 && points[i - 1][0] === t && volts - points[i - 1][1] > 2).map(([t]) => t)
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
  expect(await graph.locator("[data-slot=graph-notes]").allInnerTexts(), "that is the circuit of the run still").toEqual([])
})
