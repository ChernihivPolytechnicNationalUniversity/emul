import { readFile } from "node:fs/promises"
import { chromium, type Browser, type FileChooser, type Locator, type Page } from "playwright"
import { preview, type PreviewServer } from "vite"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { projectFile, readProjectFile } from "@/project/project-store"
import { circuit, type Circuit } from "@/schematic/code/circuit"
import { draw } from "@/schematic/code/draw"
import { GRID } from "@/schematic/geometry"
import { withDefs } from "@/schematic/registry"

let app: PreviewServer
let browser: Browser
let page: Page

const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true })
const inspector = () => page.locator("[data-slot=inspector]")
const listed = (name: string) => page.getByRole("option", { name: new RegExp(`^${name}\\b`) })
const part = (ref: string) => page.locator("[data-body]").filter({ has: page.getByText(ref, { exact: true }) })
const drawnAs = (def: string) => page.locator("[data-body]").filter({ has: page.locator(`[data-def=${def}]`) })
const digitOf = (ref: string) => part(ref).getByText(/^[01]$/)

async function choose(...path: string[]) {
  for (const item of path) await page.getByRole("menuitem", { name: new RegExp(`^${item}`) }).click()
}

const opened = (name: string) => expect.poll(() => page.title()).toBe(`${name} – εmul`)

async function openFile(file: Parameters<FileChooser["setFiles"]>[0]) {
  const chooser = page.waitForEvent("filechooser")
  await choose("File", "Open file…")
  await (await chooser).setFiles(file)
}

async function openBench(name: string, write: (c: Circuit) => void) {
  const file = await projectFile(name, await withDefs(() => draw(circuit(name, write), GRID)))
  await openFile({ name: `${name}.emul`, mimeType: file.type, buffer: Buffer.from(await file.arrayBuffer()) })
  await opened(name)
}

async function savedToFile() {
  const download = page.waitForEvent("download")
  await choose("File", "Save to file")
  return (await download).path()
}

const circuitIn = async (path: string) => (await readProjectFile(new Blob([await readFile(path)])))!.doc

const showField = () => button(/^Show the field/).click()

async function run() {
  await button("Run").click()
  await button("Pause").waitFor()
}

async function set(ref: string, to: string) {
  if ((await digitOf(ref).textContent()) === to) return
  await digitOf(ref).locator("..").click()
  await expect.poll(() => digitOf(ref).textContent()).toBe(to)
}

const lamp = async (ref: string) => /lit|off|burnt/.exec((await listed(ref).textContent())!)?.[0]
const level = (pin: string) => inspector().getByText(pin, { exact: true }).locator("+ span").textContent()
const simulated = async () => parseFloat((await page.getByText(/^\d+\.\d{3} s$/).textContent())!)

type Contact = [of: Locator, name?: string]
async function contact(of: Locator, name?: string) {
  const contacts = page.locator(`[data-object="${await of.getAttribute("data-body")}"][data-pin]`)
  return (name ? contacts.filter({ has: page.getByText(name, { exact: true }) }) : contacts).locator("circle").last()
}
const wire = async (from: Contact, to: Contact) => (await contact(...from)).dragTo(await contact(...to))

function switchesAndLamp(c: Circuit) {
  const a = c.part("logic-state", { at: [1, 7], props: { vdd: "5 V", ref: "A" } })
  const b = c.part("logic-state", { at: [1, 13], props: { vdd: "5 V", ref: "B" } })
  const lamp = c.part("led", { at: [29, 8], rotation: 180, props: { value: "red", ref: "LED1" } })
  const r = c.part("resistor", { at: [35, 8], props: { value: "470 Ω" } })
  const vcc = c.supply(21, 4, 5)
  const gnd = c.ground(21, 26)
  c.wire(lamp.pin("A"), r.pin("1"))
  c.wire(r.pin("2"), vcc, [[41, 9], [41, 4]])
  return { a: a.pin("OUT"), b: b.pin("OUT"), lamp: lamp.pin("K"), vcc, gnd }
}

const BOTH_HIGH = { a: "1", b: "1", y: "0" }
const SDLS025D_TABLE_1 = [BOTH_HIGH, { a: "0", b: "0", y: "1" }, BOTH_HIGH, { a: "0", b: "1", y: "1" }, BOTH_HIGH, { a: "1", b: "0", y: "1" }]

describe("TTL chips in the built app", () => {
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
    await page.goto(app.resolvedUrls!.local[0])
    await button("Pause").waitFor()
  })
  afterEach(() => page.close())

  it("a 74LS00 placed and wired by hand follows the function table of SDLS025D p. 10", async () => {
    await openBench("NAND bench", (c) => {
      const { a, b, lamp, gnd } = switchesAndLamp(c)
      c.free(a, b, lamp, gnd)
    })
    const search = page.getByRole("textbox", { name: "Search parts" })
    await search.click()
    await search.fill("7400")
    await button(/^74LS quad gate/).click()
    await page.locator("[data-slot=dot-field-stage]").click()
    const u1 = part("U1")
    await wire([part("A")], [u1, "1A"])
    await wire([part("B")], [u1, "1B"])
    await wire([u1, "1Y"], [part("LED1"), "K"])
    await wire([drawnAs("supply")], [u1, "VCC"])
    await wire([u1, "GND"], [drawnAs("ground")])
    await showField()
    await listed("U1 74LS00").click()
    await run()
    for (const { a, b, y } of SDLS025D_TABLE_1) {
      await set("A", a)
      await set("B", b)
      await expect.poll(async () => ({ a: await level("1A"), b: await level("1B"), y: await level("1Y"), lamp: await lamp("LED1") }), { message: `A ${a}, B ${b}` })
        .toEqual({ a, b, y, lamp: y === "0" ? "lit" : "off" })
    }
  })

  const SDLS111_SEGMENTS = ["abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "cdefg", "abc", "abcdefg", "abcfg"]

  async function settledGlyph() {
    const segments = await drawnAs("seven-segment-ca").locator("title").evaluateAll((titles) =>
      titles.map((title) => ({ name: title.textContent!, light: Number(title.parentElement!.querySelector("[opacity]")?.getAttribute("opacity") ?? 0) })))
    const full = Math.max(...segments.map(({ light }) => light))
    const lit = segments.filter(({ light }) => light > 0.95 * full && light > 0.05)
    const dark = segments.filter(({ light }) => light < 0.05)
    return lit.length + dark.length === segments.length ? lit.map(({ name }) => name).join("") : undefined
  }

  it("the decade counter shows 0 to 9 in the segments of SDLS111 p. 3, and RESET holds it at 0", async () => {
    await choose("File", "Examples", "TTL decade counter")
    await opened("TTL decade counter")
    await set("RESET", "1")
    await run()
    await expect.poll(settledGlyph).toBe(SDLS111_SEGMENTS[0])

    const seen = [SDLS111_SEGMENTS[0]]
    const watch = async () => {
      const glyph = await settledGlyph()
      if (glyph !== undefined && glyph !== seen.at(-1)) seen.push(glyph)
      return seen
    }
    const onceRound = [...SDLS111_SEGMENTS, SDLS111_SEGMENTS[0]]
    await Promise.all([set("RESET", "0"), expect.poll(watch, { interval: 20, timeout: 40_000 }).toEqual(onceRound)])

    await expect.poll(settledGlyph).toBe(SDLS111_SEGMENTS[3])
    await set("RESET", "1")
    await expect.poll(settledGlyph).toBe(SDLS111_SEGMENTS[0])
    seen.splice(0, seen.length, SDLS111_SEGMENTS[0])
    const twoClocksOn = (await simulated()) + 1
    await expect.poll(async () => (await watch()) && simulated()).toBeGreaterThan(twoClocksOn)
    expect(seen).toEqual([SDLS111_SEGMENTS[0]])
  })

  const sumAndCarry = async () => ({ s: await lamp("S"), cout: await lamp("COUT") })

  it("the TTL full adder lights S and COUT as A + B + CIN in binary for all eight rows", async () => {
    await choose("File", "Examples", "TTL full adder")
    await opened("TTL full adder")
    await showField()
    await run()
    for (const [a, b, cin] of [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1], [1, 0, 0]]) {
      await set("A", `${a}`)
      await set("B", `${b}`)
      await set("CIN", `${cin}`)
      const sum = a + b + cin
      await expect.poll(sumAndCarry, { message: `${a} + ${b} + ${cin}` }).toEqual({ s: sum % 2 ? "lit" : "off", cout: sum >= 2 ? "lit" : "off" })
    }
  })

  it("a full adder saved to a file is the same circuit when the file is opened after a reload", async () => {
    await choose("File", "Examples", "TTL full adder")
    await opened("TTL full adder")
    await set("A", "1")
    await set("CIN", "1")
    const file = await savedToFile()
    const circuit = await circuitIn(file)

    await page.reload()
    await opened("TTL full adder")
    await openFile(file)
    await opened("TTL full adder 2")
    expect(await circuitIn(await savedToFile())).toEqual(circuit)
    await showField()
    await run()
    await expect.poll(sumAndCarry).toEqual({ s: "off", cout: "lit" })
  })

  it("the inspector warns of a 74LS00's open input and VCC above 5.25 V, and shows it burnt above 7 V", async () => {
    await openBench("Open input", (c) => {
      const { a, b, lamp, vcc, gnd } = switchesAndLamp(c)
      const u1 = c.part("74ls00", { at: [16, 6] })
      c.wire(b, u1.pin("1B"))
      c.wire(u1.pin("1Y"), lamp)
      c.wire(vcc, u1.pin("VCC"))
      c.wire(u1.pin("GND"), gnd)
      c.free(a, ...(["1A", "2A", "2B", "2Y", "3A", "3B", "3Y", "4A", "4B", "4Y"] as const).map((pin) => u1.pin(pin)))
    })
    const warnings = () => inspector().getByRole("alert").allTextContents()
    const supplyAt = async (volts: string) => {
      await listed("Power rail").click()
      await inspector().getByRole("textbox", { name: "Voltage" }).fill(volts)
      await listed("U1").click()
    }
    await showField()
    await listed("U1").click()
    await set("B", "1")
    await run()
    await expect.poll(async () => ({ a: await level("1A"), lamp: await lamp("LED1") })).toEqual({ a: "1", lamp: "lit" })
    await expect.poll(warnings).toEqual([expect.stringContaining("1A is not connected: an open TTL input reads high")])

    await supplyAt("7")
    await expect.poll(warnings).toContainEqual(expect.stringContaining("VCC 7 V is above the 5.25 V maximum"))
    expect(await warnings()).not.toContainEqual(expect.stringContaining("Burnt out"))
    await supplyAt("7.5")
    await expect.poll(warnings).toContainEqual(expect.stringContaining("Burnt out"))

    await inspector().getByRole("tab", { name: "Part" }).click()
    const pageOf = (claim: string) => inspector().getByRole("listitem").filter({ hasText: claim }).getByRole("link").getAttribute("href")
    expect(await pageOf("4.75–5.25 V")).toBe("https://www.ti.com/lit/ds/symlink/sn74ls00.pdf#page=4")
    expect(await pageOf("Dies above 7 V")).toBe("https://www.ti.com/lit/ds/symlink/sn74ls00.pdf#page=4")
    expect(await pageOf("Open inputs read high")).toBe("https://www.ti.com/lit/an/sdya009c/sdya009c.pdf#page=10")
  })
})
