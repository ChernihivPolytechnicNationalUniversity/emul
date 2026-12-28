/** @module-tag needs-esp8266 */
import { resolve } from "node:path"
import { chromium, type Browser, type Page } from "playwright"
import { preview, type PreviewServer } from "vite"
import { afterAll, afterEach, assert, beforeAll, beforeEach, describe, expect, it } from "vitest"

let app: PreviewServer
let browser: Browser
let page: Page
const errors: string[] = []
const mqttSketch = resolve(import.meta.dirname, "../../firmware/esp8266/build/Mqtt.ino.elf")
const lamp = "NodeMCU Wi-Fi lamp"
const supply = "Basic power supply"
const BOOT_MS = 90_000

const control = (name: string) => page.locator("[data-slot=sim-controls]").getByRole("button", { name, exact: true })
const tab = (name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) }).click()

async function open(menu: "Examples" | "Open recent", name: string) {
  for (const item of ["File", menu, name]) await page.getByRole("menuitem", { name: new RegExp(`^${item}`) }).click()
  await page.waitForFunction((title) => document.title.startsWith(title), name)
  if (menu === "Open recent") await control("Run").click()
  if (name !== supply) await control("Pause").waitFor()
}

describe("ESP8266 in the built app", () => {
  beforeAll(async () => {
    app = await preview({ logLevel: "error", preview: { proxy: {} } })
    browser = await chromium.launch()
  })
  afterAll(async () => {
    await browser?.close()
    await app?.close()
  })
  beforeEach(async () => {
    page = await browser.newPage({ viewport: { width: 1550, height: 980 } })
    errors.length = 0
    page.on("pageerror", (error) => errors.push(error.message))
    page.setDefaultTimeout(30_000)
    await page.goto(new URL("/?example=power-supply", app.resolvedUrls!.local[0]).href)
    await page.waitForFunction((title) => document.title.startsWith(title), supply)
    await page.locator("[data-slot=component]").first().waitFor()
  })
  afterEach(async () => {
    await page.close()
    assert.deepEqual(errors, [], "errors on the page")
  })

  it.each([[lamp, "Lamp"], ["D1 mini Wi-Fi relay", "Relay"]])("%s switches from its page before and after a project change", async (name, title) => {
    const switchFromPage = async () => {
      await tab("Browser")
      const frame = page.frameLocator(`iframe[title="${title}"]`)
      const heading = (state: string) => frame.getByRole("heading", { name: `The ${title.toLowerCase()} is ${state}` })
      // The board boots and joins Wi-Fi first, at the pace the machine can emulate it.
      await heading("off").waitFor({ timeout: BOOT_MS })
      for (const state of ["on", "off"]) {
        await frame.getByRole("button", { name: `Turn ${state}` }).click()
        await heading(state).waitFor()
        await page.locator("[data-def=led] circle[opacity][stroke=none]").waitFor({ state: state === "on" ? "visible" : "detached" })
      }
    }
    await open("Examples", name)
    await switchFromPage()
    await open("Examples", supply)
    await page.getByText("Pages served by your board").waitFor()
    expect(await page.locator("iframe").count()).toBe(0)
    await open("Open recent", name)
    await switchFromPage()
  }, 300_000)

  it("the MQTT sketch switches D4, leaves its topics behind and reconnects on return", async () => {
    const light = (id: string) => page.locator(`[data-def=nodemcu-devkit] [data-led=${id}] .led-core`).evaluate((lens) => Number(getComputedStyle(lens).opacity))
    const publish = async () => {
      await tab("MQTT")
      const mqtt = page.getByRole("region", { name: "MQTT" })
      await mqtt.getByText("Connected: lamp", { exact: true }).waitFor()
      await mqtt.getByRole("button", { name: /^lamp\/set awaited/ }).waitFor()
      await mqtt.getByLabel("Topic", { exact: true }).fill("lamp/set")
      for (const state of ["on", "off"]) {
        await mqtt.getByLabel("Message", { exact: true }).fill(state)
        await mqtt.getByRole("button", { name: "Send", exact: true }).click()
        await mqtt.getByRole("button", { name: /^lamp\/state/ }).getByText(state, { exact: true }).waitFor()
        await expect.poll(async () => (await light("LED2")) > 0, { timeout: 30_000 }).toBe(state === "on")
      }
    }
    await open("Examples", lamp)
    await control("Pause").click()
    await page.locator("[data-slot=component][data-def=nodemcu-devkit]").click()
    const chooser = page.waitForEvent("filechooser")
    await page.getByRole("button", { name: "Replace", exact: true }).click()
    await (await chooser).setFiles(mqttSketch)
    await page.getByText("Mqtt.ino.elf", { exact: true }).first().waitFor()
    await control("Run").click()
    await publish()
    await open("Examples", supply)
    await page.getByText("Messages of your boards").waitFor()
    expect(await page.getByTitle("lamp/state", { exact: true }).count()).toBe(0)
    await open("Open recent", lamp)
    await publish()
  }, 120_000)
})
