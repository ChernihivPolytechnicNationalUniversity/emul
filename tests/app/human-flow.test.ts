import { readFile } from "node:fs/promises"
import { chromium, type Browser, type Locator, type Page } from "playwright"
import { preview, type PreviewServer } from "vite"
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest"

const api = process.env.EMUL_API
const viewport = { width: 1800, height: 1100 }
let app: PreviewServer
let browser: Browser
let page: Page
let step: number
let flow: string

beforeAll(async () => {
  app = await preview({ logLevel: "error", preview: { port: 4482, proxy: api ? { "/api": api } : {} } })
  browser = await chromium.launch()
})

afterAll(async () => {
  await browser?.close()
  await app?.close()
})

beforeEach(async ({ task }) => {
  step = 0
  flow = task.name.split(" ")[0]
  const context = await browser.newContext({ viewport })
  page = await context.newPage()
  page.setDefaultTimeout(8_000)
  await page.goto(app.resolvedUrls!.local[0])
  await button("Pause").waitFor()
  await choose("File", "New project")
  await opened("Untitled")
  await expect.poll(() => bodies().count()).toBe(0)
  await shot("empty")
})

afterEach(async ({ task }) => {
  if (task.result?.state === "fail") await shot("failure")
  await page.context().close()
})

const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true })
const bodies = () => page.locator("[data-body] [data-def]")
const part = (def: string) => page.locator(`[data-body] [data-def="${def}"]`)
const inspector = () => page.locator("[data-slot=inspector]")
const listed = (name: string) => page.getByRole("option", { name: new RegExp(`^${name}\\b`) })
const opened = (name: string) => expect.poll(() => page.title()).toBe(`${name} – εmul`)

async function shot(label: string) {
  if (!process.env.PICTURES) return
  const file = `${flow}/${String(++step).padStart(2, "0")}-${label}.png`
  await page.screenshot({ path: `${process.env.PICTURES}/${file}` })
}

async function choose(...path: string[]) {
  for (const item of path) await page.getByRole("menuitem", { name: new RegExp(`^${item}`) }).click()
}

async function place(name: string, def: string, x: number, y: number, row = name, query = name) {
  const search = page.getByRole("textbox", { name: "Search parts" })
  await search.click()
  await search.fill(query)
  const item = button(new RegExp(`^${row}\\b`)).first()
  await item.hover()
  const card = page.locator("[data-slot=part-card]")
  await card.getByText(name, { exact: true }).first().waitFor()
  await card.getByText(/(ATmega328P · AVR|STM32F429ZI · Cortex-M4F|[24] pins · )/).first().waitFor()
  await shot(`card-${def}`)
  await item.click()
  await page.mouse.click(x, y)
  await part(def).waitFor()
  await shot(`placed-${def}`)
  return part(def)
}

async function pin(of: Locator, id: string) {
  const object = await of.locator("..").getAttribute("data-body")
  return page.locator(`[data-object="${object}"][data-pin="${id}"] circle`).last()
}

const wires = () => page.locator("[data-slot=wires] [data-wire] > path[data-base]")

async function wire(from: Locator, a: string, to: Locator, b: string) {
  const count = await wires().count()
  await (await pin(from, a)).dragTo(await pin(to, b))
  await expect.poll(() => wires().count()).toBeGreaterThan(count)
  await shot(`wire-${a}-${b}`)
}

async function program(sketch: string) {
  const source = await page.context().newPage()
  const code = await readFile(`tests/app/sketches/${sketch}.ino`, "utf8")
  await source.goto("data:text/plain;charset=utf-8," + encodeURIComponent(code))
  await source.bringToFront()
  await source.keyboard.press("Control+a")
  await source.keyboard.press("Control+c")
  await source.close()
  await page.bringToFront()
  await part("arduino-uno").click()
  await button("Code…").click()
  const editor = page.locator(".monaco-editor .view-lines")
  await editor.click()
  await page.keyboard.press("Control+a")
  await page.keyboard.press("Control+v")
  await editor.getByText(sketch === "Button" ? "buttonPin" : "trigPin", { exact: false }).first().waitFor()
  await shot("sketch")
  await button("Compile").click()
  await shot("compile")
  const result = page.locator("[data-slot=code-panel]").getByText(/^(ok|failed) · /)
  expect(await result.innerText({ timeout: 20_000 })).toMatch(/^ok/)
  await page.getByText(/programmed$/).waitFor({ timeout: 20_000 })
  await shot("programmed")
  await button("Close code panel").click()
}

async function drawing() {
  return {
    parts: await bodies().evaluateAll((nodes) => nodes.map((node) => {
      const { left, top, transform } = (node as SVGElement).style
      return [node.getAttribute("data-def"), left, top, transform]
    }).sort()),
    leads: await wires().evaluateAll((paths) => paths.map((path) => path.getAttribute("d")).sort()),
  }
}

async function exercise(check: () => Promise<void>) {
  await button("Run").click()
  await button("Pause").waitFor()
  await shot("running")
  await check()
  await button("Pause").click()
  await button("Run").waitFor()
  await shot("paused")
}

async function roundTrip(check: () => Promise<void>) {
  await exercise(check)
  const original = await drawing()
  await choose("File")
  await shot("save-menu")
  const download = page.waitForEvent("download")
  await choose("Save to file")
  const file = await (await download).path()
  await shot("saved")
  await page.reload()
  await opened("Untitled")
  await expect.poll(drawing).toEqual(original)
  await shot("reloaded")
  await choose("File")
  await shot("open-menu")
  const chooser = page.waitForEvent("filechooser")
  await choose("Open file…")
  await (await chooser).setFiles(file)
  await opened("Untitled 2")
  await expect.poll(drawing).toEqual(original)
  await shot("opened")
  await exercise(check)
}

async function share() {
  const original = await drawing()
  await choose("File", "Copy share link")
  const link = page.getByText(/^http.*\/s\/[a-zA-Z0-9]{8}$/)
  await link.waitFor()
  await shot("share-link")
  const visitor = await browser.newPage({ viewport })
  await visitor.goto((await link.innerText()).trim())
  await page.context().close()
  page = visitor
  page.setDefaultTimeout(8_000)
  await expect.poll(drawing).toEqual(original)
  await shot("opened-share")
}

async function press(control: Locator, whileHeld: () => Promise<void>) {
  await control.hover()
  await page.mouse.down()
  try {
    await whileHeld()
  } finally {
    await page.mouse.up()
  }
}

async function contactClosed() {
  return part("pushbutton").locator(".body").evaluate((body) => {
    const bar = body.querySelector("path:last-of-type")!.getBoundingClientRect()
    const contacts = [...body.querySelectorAll("circle")].map((dot) => dot.getBoundingClientRect())
    return contacts.length === 2 && contacts.every(({ left, right, top, bottom }) =>
      bar.left <= (left + right) / 2 && bar.right >= (left + right) / 2 && bar.top >= top && bar.bottom <= bottom)
  })
}

async function wiresOverValue(resistor: Locator) {
  const value = await resistor.locator("..").locator('[data-field$=":value"]').boundingBox()
  expect(value).toBeTruthy()
  return wires().evaluateAll((paths, box) => paths.filter((node) => {
    const path = node as SVGPathElement
    const matrix = path.getScreenCTM()!
    const length = path.getTotalLength()
    for (let d = 0; d <= length; d++) {
      const { x, y } = path.getPointAtLength(d).matrixTransform(matrix)
      if (x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height) return true
    }
    return false
  }).length, value!)
}

async function buttonLed() {
  if (await button(/^Show the field/).isVisible()) await button(/^Show the field/).click()
  await choose("View", "Fit all")
  await shot("field")
  expect.soft(await listed("U1").innerText()).toContain("Arduino Uno R3")
  const lamp = async () => /lit|off|burnt/.exec((await listed("LED1").textContent())!)?.[0]
  await expect.poll(lamp).toBe("off")
  expect.soft(await contactClosed(), "SW1 starts open").toBe(false)
  await press(part("pushbutton").locator(".parts circle"), async () => {
    await expect.poll(lamp).toBe("lit")
    expect.soft(await contactClosed(), "SW1 bridges both contacts while lit").toBe(true)
    await shot("pressed-lit")
  })
  await expect.poll(lamp).toBe("off")
  expect.soft(await contactClosed(), "SW1 opens on release").toBe(false)
  await shot("released-dark")
}

it.runIf(api)("Button follows Arduino Button on D2 and D13 through file and share", async () => {
  const uno = await place("Arduino Uno R3", "arduino-uno", 810, 590)
  const led = await place("LED", "led", 845, 220)
  await place("Resistor", "resistor", 600, 220)
  const r1 = part("resistor").first()
  const resistance = inspector().getByRole("textbox", { name: "Resistance" })
  await resistance.fill("0.22")
  await resistance.press("Tab")
  await shot("series-resistance")
  await r1.click()
  await page.keyboard.press("Control+c")
  await shot("copy")
  await page.keyboard.press("Control+v")
  const r2 = part("resistor").nth(1)
  await r2.waitFor()
  await shot("paste")
  await r2.hover()
  await page.mouse.down()
  await page.mouse.move(1260, 655, { steps: 8 })
  await page.mouse.up()
  await shot("move")
  await page.keyboard.press("r")
  await page.keyboard.press("r")
  const upright = async () => {
    const box = await r2.boundingBox()
    return box && box.height > box.width
  }
  await expect.poll(upright).toBe(true)
  await shot("rotate")
  await page.keyboard.press("Delete")
  await r2.waitFor({ state: "detached" })
  await shot("delete")
  await page.keyboard.press("Control+z")
  await expect.poll(upright).toBe(true)
  await shot("undo")
  await page.keyboard.press("Control+Shift+z")
  await r2.waitFor({ state: "detached" })
  await shot("redo")
  await page.keyboard.press("Control+z")
  await r2.click()
  await shot("restore")
  await resistance.fill("10")
  await resistance.press("Tab")
  await shot("pull-down")
  const sw = await place("Pushbutton", "pushbutton", 1220, 385)
  await wire(uno, "IOH-6", r1, "1")
  await wire(r1, "2", led, "1")
  await wire(led, "2", uno, "IOH-7")
  await wire(uno, "POWER-5", sw, "2")
  expect.soft(await wiresOverValue(r2), "the automatic 5 V wire clears R2's printed value").toBe(0)
  await wire(uno, "IOL-3", sw, "1")
  await wire(r2, "1", sw, "1")
  await wire(r2, "2", uno, "POWER-6")
  await program("Button")
  await roundTrip(buttonLed)
  await share()
  await exercise(buttonLed)
})

it.runIf(api)("Sonar reports distance over USB serial from the four-pin HC-SR04 Ping sketch", async () => {
  const uno = await place("Arduino Uno R3", "arduino-uno", 765, 640)
  const sensor = await place("HC-SR04 ultrasonic sensor", "hc-sr04", 1170, 290, "Ultrasonic sensor", "HC-SR04")
  await wire(uno, "POWER-5", sensor, "VCC")
  await wire(uno, "POWER-6", sensor, "GND")
  await wire(uno, "IOL-3", sensor, "TRIG")
  await wire(uno, "IOL-5", sensor, "ECHO")
  await program("hc-sr04")
  const distance = inspector().getByRole("textbox", { name: "Distance" })
  let expected = 100
  async function read(cm: number) {
    const stream = page.getByLabel("Serial stream")
    const latest = async () => Number([...(await stream.innerText()).matchAll(/(\d+)cm/g)].at(-1)?.[1])
    await expect.poll(async () => Math.abs(await latest() - cm), { message: `Serial distance within 1 cm of ${cm}` }).toBeLessThanOrEqual(1)
    await shot(`serial-${cm}cm`)
  }
  await roundTrip(async () => {
    await uno.click()
    await button(/^Open .* in Computer/).click()
    await shot("computer")
    await sensor.click()
    expect(await distance.inputValue()).toBe(String(expected))
    await read(expected)
    expected = expected === 100 ? 40 : 100
    await distance.fill(String(expected))
    await distance.press("Enter")
    await shot("changed-distance")
    await read(expected)
    await page.keyboard.press("p")
  })
})

it("Nucleo toggles LD3 on each USER press with the STM32F429 HAL blink ELF", async () => {
  const nucleo = await place("Nucleo-F429ZI", "nucleo-f429zi", 880, 540)
  const chooser = page.waitForEvent("filechooser")
  await button("Load…").click()
  await (await chooser).setFiles("firmware/examples/nucleo-blink.elf")
  await inspector().getByText("nucleo-blink.elf").waitFor()
  await shot("loaded-elf")
  await choose("View", "Fit all")
  await roundTrip(async () => {
    const light = (id: string) => nucleo.locator(`[data-led=${id}] .led-core`).evaluate((lens) => Number(getComputedStyle(lens).opacity))
    await expect.poll(() => light("LD1")).toBeGreaterThan(0)
    await expect.poll(() => light("LD3")).toBe(0)
    for (const lit of [true, false]) {
      await press(nucleo.getByRole("button", { name: "B1", exact: true }), async () => {
        await expect.poll(async () => (await light("LD3")) > 0).toBe(lit)
        await shot(lit ? "pressed-lit" : "pressed-dark")
      })
      expect(await light("LD3") > 0).toBe(lit)
      await shot("released")
    }
  })
})
