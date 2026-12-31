import { readFile } from "node:fs/promises"
import { chromium, type Browser, type Page } from "playwright"
import { preview, type PreviewServer } from "vite"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { projectFile } from "@/project/project-store"

const ARTIFACT = "/built/firmware.elf"

describe("Compile in the built app", () => {
  let app: PreviewServer
  let browser: Browser
  let page: Page

  beforeAll(async () => {
    app = await preview({ logLevel: "error", preview: { proxy: {} } })
    browser = await chromium.launch()
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(10_000)
  })
  afterAll(async () => {
    await browser?.close()
    await app?.close()
  })

  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true })
  const simulated = async () => parseFloat((await page.getByText(/^\d+\.\d{3} s$/).textContent())!)
  const light = (led: string) => page.locator(`[data-led=${led}]`).evaluate((lamp) => Math.round(255 * Number(getComputedStyle(lamp).getPropertyValue("--led-level"))))

  /** What the build service makes of the project from now on. */
  async function builds(example: string) {
    const elf = await readFile(`firmware/examples/${example}`)
    await page.unrouteAll()
    const result = { ok: true, error: null, finishedAt: "2026-01-01T00:00:00Z", durationMs: 1290 }
    await page.route("**/api/jobs", (route) => route.fulfill({ json: { id: "job" } }))
    await page.route("**/api/jobs/job", (route) => route.fulfill({ json: { id: "job", state: "completed", result, error: null, artifacts: [{ name: "firmware.elf", size: elf.length, contentType: "application/octet-stream", url: ARTIFACT }] } }))
    await page.route(`**${ARTIFACT}`, (route) => route.fulfill({ body: elf, contentType: "application/octet-stream" }))
  }

  async function compile(example: string) {
    await builds(example)
    const programmed = page.getByText(/^U1 programmed$/)
    await programmed.waitFor({ state: "detached" })
    await button("Compile").click()
    await programmed.waitFor({ timeout: 30_000 })
    const then = await simulated()
    await expect.poll(simulated, { timeout: 20_000, message: `${example}: simulated time goes on` }).toBeGreaterThan(then + 0.5)
  }
  const blinks = (when: string) => expect.poll(() => light("LD2"), { timeout: 20_000, interval: 50, message: `LD2 blinks ${when}` }).toBeGreaterThan(0)

  it("programs a running board, with a program on it or without, and the bench runs on", async () => {
    await page.goto(app.resolvedUrls!.local[0])
    await button("Pause").waitFor()
    const file = await projectFile("Bare board", { objects: [{ id: "u1", def: "nucleo-f429zi", x: 480, y: 240, props: { ref: "U1" } }], wires: [], parts: {} })
    const chooser = page.waitForEvent("filechooser")
    for (const item of ["File", "Open file…"]) await page.getByRole("menuitem", { name: new RegExp(`^${item}`) }).click()
    await (await chooser).setFiles({ name: "Bare board.emul", mimeType: file.type, buffer: Buffer.from(await file.arrayBuffer()) })
    await expect.poll(() => page.title()).toBe("Bare board – εmul")

    await button("Run").click()
    await expect.poll(simulated).toBeGreaterThan(0.2)
    expect(await light("LD2"), "no program: the LED is dark").toBe(0)

    await page.locator("[data-def=nucleo-f429zi]").first().click()
    await button("Code…").click()
    await page.locator("[data-slot=new-project]").getByRole("button", { name: /^Blink/ }).click()
    await compile("nucleo-blink.elf")
    await blinks("with the first program")
    await compile("nucleo-encoder.elf")
    await compile("nucleo-blink.elf")
    await blinks("with a program put over another")
  })
})
