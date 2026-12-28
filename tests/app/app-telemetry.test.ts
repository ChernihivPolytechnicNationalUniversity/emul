import { chromium, type Browser, type Page } from "playwright"
import { preview, type PreviewServer } from "vite"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

type Value = { stringValue?: string; intValue?: number; doubleValue?: number; boolValue?: boolean; kvlistValue?: { values: Attribute[] } }
type Attribute = { key: string; value: Value }
type LogRecord = { body?: Value; attributes: Attribute[] }

const COLLECTOR = "https://collector.test"
let app: PreviewServer
let browser: Browser

const plain = (v: Value): unknown => (v.kvlistValue ? Object.fromEntries(v.kvlistValue.values.map((a) => [a.key, plain(a.value)])) : (v.stringValue ?? v.intValue ?? v.doubleValue ?? v.boolValue))
const fields = (r: LogRecord) => ({ body: r.body && plain(r.body), ...Object.fromEntries(r.attributes.map((a) => [a.key, plain(a.value)])) }) as Record<string, unknown>

async function visit(path: string, prepare?: (page: Page) => Promise<unknown>) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const sent: Record<string, unknown>[] = []
  const raw: string[] = []
  await page.route("**/config.json", (r) => r.fulfill({ json: { version: "9.9.9", telemetry: { url: `${COLLECTOR}/browser/v1/logs` } } }))
  await page.route(`${COLLECTOR}/**`, (r) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
    const body = r.request().postData()
    if (r.request().method() === "POST" && body) {
      raw.push(body)
      for (const resource of JSON.parse(body).resourceLogs) for (const scope of resource.scopeLogs) sent.push(...scope.logRecords.map(fields))
    }
    return r.fulfill({ status: 200, headers, json: {} })
  })
  await prepare?.(page)
  await page.goto(new URL(path, app.resolvedUrls!.local[0]).href)
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor()
  return { page, sent, raw }
}

const of = (sent: Record<string, unknown>[], type: string) => sent.filter((r) => r.body === type)

describe("app telemetry", () => {
  beforeAll(async () => {
    app = await preview({ logLevel: "error", preview: { port: 4391, proxy: {} } })
    browser = await chromium.launch()
  })
  afterAll(async () => {
    await browser?.close()
    await app?.close()
  })

  it("reports the load, the run and every second of it with what took the time", async () => {
    const { page, sent } = await visit("/")
    await expect.poll(() => of(sent, "sim-second").length, { timeout: 30_000 }).toBeGreaterThan(3)
    const stages = of(sent, "load-stage").map((r) => (r["faro.measurement.context"] as { stage: string }).stage)
    expect(stages).toEqual(expect.arrayContaining(["script", "painted", "bench-ready", "first-step"]))
    const start = sent.find((r) => r.body === "run-start")!["event.attributes"] as Record<string, string>
    expect(start).toMatchObject({ auto: "true", from: "esp-radar", chips: "ESP8266EX" })
    const second = of(sent, "sim-second").at(-1)!
    const values = second["measurement.values"] as Record<string, number>
    expect(values.target).toBe(1)
    expect(values.rate).toBeGreaterThan(0)
    expect(values.cores + values.digital + values.solver + values.bench + values.snapshot).toBeCloseTo(1, 1)
    expect(values.cores).toBeGreaterThan(0)
    expect(sent.some((r) => (r["faro.measurement.context"] as { what?: string } | undefined)?.what === "firmware")).toBe(true)
    await page.close()
  })

  it("sends nothing with Do Not Track", async () => {
    const { page, raw } = await visit("/", (p) => p.addInitScript(() => Object.defineProperty(navigator, "doNotTrack", { value: "1" })))
    await page.waitForFunction(() => performance.now() > 9000)
    expect(raw).toEqual([])
    await page.close()
  })

  it("reports an error without what it quotes, and stops when switched off", async () => {
    const { page, sent, raw } = await visit("/")
    await page.evaluate(() => setTimeout(() => { throw new Error('Cannot read "my secret.c" at https://emul.test/s/Abc123', { cause: new Error('at https://emul.test/s/Xyz789') }) }))
    await expect.poll(() => sent.filter((r) => r["exception.message"]).length, { timeout: 15_000 }).toBe(1)
    expect(raw.join("")).not.toMatch(/my secret|Abc123|Xyz789/)
    expect(sent.find((r) => r["exception.message"])!["exception.message"]).toContain("Cannot read “…”")
    await page.getByRole("menuitem", { name: /^Help/ }).click()
    await page.getByRole("menuitemcheckbox", { name: "Send performance data" }).click()
    const before = raw.length
    const from = await page.evaluate(() => performance.now())
    await page.waitForFunction((t) => performance.now() > t + 7000, from)
    expect(raw.length).toBeLessThanOrEqual(before + 1)
    await page.close()
  })
})
