import { layouts } from "../../src/schematic/boards/layouts"
import { chromium, type Browser, type Page } from "playwright"
import ts from "typescript"
import { afterAll, beforeAll, expect, it } from "vitest"
import { entries, openPage, visit } from "./library"
import { revealPartFields } from "./review"
import { signedAngle } from "@/components/field/label-controls"
import { mountedNames } from "@/schematic/mounted-part"

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser)
})
afterAll(async () => browser?.close())

const families = new Set<string>(mountedNames)
const parts = entries.filter(e => e.type === "docs" && e.title.startsWith("Field/") && families.has(e.title.split("/").at(-1)!))
const field = (key: string) => page.locator(`.field-controls [name="${key}"]`)

function checkSnippet(source: string) {
  const result = ts.transpileModule(source, {
    fileName: "Example.tsx",
    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
    reportDiagnostics: true,
  })
  expect(result.diagnostics?.map(issue => ts.flattenDiagnosticMessageText(issue.messageText, "\n"))).toEqual([])
}

it("publishes each of the sixteen approved mounted families once", () => {
  expect(parts).toHaveLength(16)
  expect(parts.map(part => part.title.split("/").at(-1)).sort()).toEqual([...families].sort())
})

it("updates the native Canvas source when the development server sends only storyArgsUpdated", async () => {
  const docs = await visit(page, "field-passives-polarisedcapacitor--docs")
  const preview = docs.locator(".ref-preview")
  await preview.locator(".docblock-code-toggle").click()
  const code = preview.locator("pre").first()
  await expect.poll(() => code.innerText()).toContain("angle={-90}")
  const original = await code.innerText()
  await page.evaluate(() => {
    type Channel = { emit: (event: string, ...args: unknown[]) => void }
    const channel = (window as unknown as { __STORYBOOK_ADDONS_CHANNEL__: Channel }).__STORYBOOK_ADDONS_CHANNEL__
    const emit = channel.emit.bind(channel)
    channel.emit = (event, ...args) => {
      if (event !== "storybook/docs/snippet-rendered") emit(event, ...args)
    }
  })
  const subject = preview.locator("[data-mounted-part]")
  for (const angle of [37, 55, 0]) {
    await field("angle").fill(String(angle))
    await expect.poll(() => subject.getAttribute("transform")).toBe(`rotate(${angle})`)
    await expect.poll(() => code.innerText()).toContain(`angle={${angle}}`)
  }
  await docs.getByRole("button", { name: "Reset controls" }).click()
  await expect.poll(() => code.innerText()).toBe(original)
})

it("keeps numeric body codes and dotted references intact in links from the board inspector", async () => {
  for (const [first, expected] of [["0", "0"], ["103", "103"], ["1 dot 0", "1.0"], ["8 dot 000", "8.000"]]) {
    const args = `first:${first};second:25;showPrint:true;showLabel:true;caption:PWRLED dot R1`
    await page.goto("http://storybook.test/iframe.html?viewMode=story&id=field-passives-chipresistor--playground&args=" + encodeURIComponent(args))
    const subject = page.locator("#storybook-root")
    await expect.poll(() => subject.locator("[data-feature=print]").allTextContents()).toEqual([expected, "25"])
    expect(await subject.locator("[data-feature=label]").allTextContents()).toEqual(["PWRLED.R1"])
  }
})

for (const { id, title } of parts) {
  it(`${title} prints every example level or from bottom to top`, async () => {
    const stories = entries.filter(entry => entry.title === title && entry.type === "story")
    expect(stories).toHaveLength(title.endsWith("/Inductor") ? 4 : 3)
    for (const story of stories) {
      const root = await visit(page, story.id)
      const lines = await root.locator("[data-feature=print]").evaluateAll(nodes => nodes.map(node => {
        const { a, b, c, d } = (node as SVGTextElement).getScreenCTM()!
        const level = a > 0 && d > 0 && Math.abs(b / a) < 1e-5 && Math.abs(c / d) < 1e-5
        const upwards = b < 0 && c > 0 && Math.abs(a / b) < 1e-5 && Math.abs(d / c) < 1e-5
        return { text: node.textContent, upright: level || upwards }
      }))
      if (story.id === "field-protection-fuse--playground") expect(lines.map(line => line.text)).toEqual(["F"])
      expect.soft(lines.filter(line => !line.upright), story.id).toEqual([])
    }
  })

  it(`${title} Show code follows the actual package, edits and reset`, async () => {
    const root = await visit(page, id)
    const preview = root.locator(".ref-preview")
    const name = title.split("/")[2]
    const snippet = preview.locator("pre").first()
    await preview.locator(".docblock-code-toggle").click()
    await expect.poll(() => snippet.innerText()).toContain("<" + name)
    const initial = await snippet.innerText()
    checkSnippet(initial)
    expect(initial).toContain("@/components/field/MountedParts")
    expect(initial).toContain("<svg")
    expect(initial).not.toMatch(/meta\.story|\bPreview\b|\bshowPrint\b|\bshowLabel\b|\[object Object\]/)
    const part = preview.locator("[data-mounted-part]")
    const pins = await part.getAttribute("data-pins")
    if (name === "Accelerometer" || name === "Transformer") expect(initial).not.toContain("pins={")
    else if (pins) expect(initial).toContain(`pins={${pins}}`)
    if (name === "Crystal") expect(initial).toContain("SMD metal")
    await revealPartFields(root)
    const marking = 'S1"<B&{C}'
    await field("first").fill(marking)
    await field("caption").fill("REF42")
    await field("angle").fill("37")
    await expect.poll(() => part.getAttribute("transform")).toBe("rotate(37)")
    await expect.poll(() => snippet.innerText()).toContain("angle={37}")
    const edited = await snippet.innerText()
    checkSnippet(edited)
    expect(edited).toContain(JSON.stringify(marking))
    expect(await part.locator("[data-feature=print]").first().textContent()).toBe(marking)
    expect(edited).toContain("REF42")
    await field("showPrint").press("Space")
    await expect.poll(() => snippet.innerText()).not.toContain("S1")
    expect(await snippet.innerText()).toContain("REF42")
    await root.getByRole("button", { name: "Reset controls" }).click()
    await expect.poll(() => snippet.innerText()).toBe(initial)
  })

  it(`${title} edits, hides and restores the stamp and the board label independently`, async () => {
    const root = await visit(page, id)
    const preview = root.locator(".ref-preview")
    const body = preview.locator("[data-mounted-part]")
    const stamp = body.locator("[data-feature=print]")
    const caption = preview.locator("[data-feature=label]")
    const original = await stamp.allTextContents()
    expect(await body.getAttribute("data-mounted-part")).toBe(title.split("/")[2])
    expect(await body.getAttribute("data-tier")).toBe("full")
    expect(await preview.locator("button,[tabindex],[data-pin]").and(preview.locator("svg *")).count()).toBe(0)
    expect(await caption.count()).toBe(0)
    await revealPartFields(root)
    await field("first").fill("P1")
    await field("second").fill("47")
    await field("caption").fill("U2")
    await expect.poll(() => stamp.allTextContents()).toEqual(["P1", "47"])
    const angle = () => stamp.first().evaluate(node => {
      const { a, b } = (node as SVGTextElement).getScreenCTM()!
      return Math.atan2(b, a) * 180 / Math.PI
    })
    const upright = Math.round(await angle())
    expect([0, -90].map(turn => turn + 0)).toContain(upright + 0)
    const relative = Number(await field("printAngle").inputValue())
    await field("printAngle").fill(String(signedAngle(relative + 37)))
    await expect.poll(angle).toBeCloseTo(upright + 37)
    await expect.poll(() => caption.allTextContents()).toEqual(["U2"])
    await field("showPrint").press("Space")
    await expect.poll(() => stamp.count()).toBe(0)
    expect(await caption.allTextContents()).toEqual(["U2"])
    await field("showPrint").press("Space")
    await expect.poll(() => stamp.allTextContents()).toEqual(["P1", "47"])
    await field("showLabel").press("Space")
    await expect.poll(() => caption.count()).toBe(0)
    await field("showLabel").press("Space")
    await expect.poll(() => caption.allTextContents()).toEqual(["U2"])
    await root.getByRole("button", { name: "Reset controls" }).click()
    await expect.poll(() => stamp.allTextContents()).toEqual(original)
    await expect.poll(() => caption.count()).toBe(0)
  })
}

it("Netduino R4, R14 and Uno RN1 keep the correct numbers of leads and body codes", async () => {
  const root = await visit(page, "field-passives-resistorarray--packages")
  const rows = await root.locator("figure").evaluateAll(items => items.map(item => [
    item.querySelector("figcaption")?.textContent,
    item.querySelectorAll("[data-feature=lead]").length,
    item.querySelector("[data-feature=print]")?.textContent,
  ]))
  expect(rows).toEqual([["Netduino R4", 8, undefined], ["Netduino R14", 4, undefined], ["Uno RN1", 8, "103"]])
})

for (const [id, counts, indexed] of [
  ["passives-resistorarray", [8, 4, 8], []],
  ["semiconductors-transistor", [3, 6, 3], [6]],
] as const) {
  it(`${id} changes the lead count of a custom case and marks pin one only on a six-lead transistor`, async () => {
    const root = await visit(page, "field-" + id + "--docs")
    const part = root.locator("[data-mounted-part]")
    await revealPartFields(root)
    for (const count of counts) {
      const choice = root.getByRole("radio", { name: String(count), exact: true })
      await choice.click()
      await expect.poll(() => part.locator("[data-feature=lead]").count()).toBe(count)
      await expect.poll(() => choice.isChecked()).toBe(true)
      expect(await part.getAttribute("data-pins")).toBe(String(count))
      expect(await part.locator("[data-feature=index]").count()).toBe((indexed as readonly number[]).includes(count) ? 1 : 0)
    }
  })
}

it("HX1198NL keeps 16 pins while Focus switches from banks to individual leads at 170%", async () => {
  const root = await visit(page, "field-passives-transformer--docs")
  const part = root.locator("[data-mounted-part]")
  for (const zoom of [100, 169, 170, 200, 169]) {
    await field("zoom").fill(String(zoom))
    await expect.poll(() => part.locator("[data-feature=lead]").count()).toBe(zoom >= 170 ? 16 : 0)
    expect(await part.locator("[data-feature=bank]").count()).toBe(zoom >= 170 ? 0 : 2)
    expect(await part.getAttribute("data-pins")).toBe("16")
  }
})

for (const [id, side] of [
  ["passives-polarisedcapacitor", "positive"],
  ["passives-tantalumcapacitor", "positive"],
  ["passives-electrolyticcan", "negative"],
  ["semiconductors-chipdiode", "cathode"],
] as const) {
  it(`${id} keeps the ${side} band attached when the unprinted package is reflected and rotated`, async () => {
    const root = await visit(page, "field-" + id + "--docs")
    const band = root.locator("[data-feature=band]")
    const direction = () => band.evaluate(node => {
      const mark = node.getBoundingClientRect()
      const drawing = node.closest("svg")!.getBoundingClientRect()
      const dx = mark.x + mark.width / 2 - (drawing.x + drawing.width / 2)
      const dy = mark.y + mark.height / 2 - (drawing.y + drawing.height / 2)
      return [dx, dy].map(offset => Math.sign(Math.round(offset)) + 0)
    })
    if (id === "passives-polarisedcapacitor") {
      await expect.poll(direction).toEqual([0, 1])
      await field("showPrint").press("Space")
      await field("first").fill("1")
      await expect.poll(() => root.locator("[data-feature=print]").count()).toBe(1)
    }
    await field("showPrint").press("Space")
    await expect.poll(() => root.locator("[data-feature=print]").count()).toBe(0)
    await field("angle").fill("0")
    await expect.poll(direction).toEqual([-1, 0])
    await field("mirror").press("Space")
    await expect.poll(direction).toEqual([1, 0])
    await field("angle").fill("90")
    await expect.poll(direction).toEqual([0, 1])
  })
}

it("Uno Z1 and Z2 retain the unpolarised centre patch until the case carries print", async () => {
  const root = await visit(page, "field-protection-varistor--docs")
  const subject = root.locator("[data-mounted-part]")
  const patch = subject.locator("[data-feature=patch]")
  expect(await subject.locator("[data-feature=band]").count()).toBe(0)
  expect(await patch.count()).toBe(1)
  await field("showPrint").press("Space")
  expect(await patch.count()).toBe(1)
  await field("second").fill("Z")
  await expect.poll(() => patch.count()).toBe(0)
  await field("showPrint").press("Space")
  await expect.poll(() => patch.count()).toBe(1)
})

it("Discovery U5 retains fourteen contacts and one index through reflection and automatic detail", async () => {
  const root = await visit(page, "field-sensors-accelerometer--docs")
  const subject = root.locator("[data-mounted-part]")
  expect(await field("pins").count()).toBe(0)
  expect(await field("form").count()).toBe(0)
  await field("mirror").press("Space")
  await expect.poll(() => subject.locator("g").first().getAttribute("transform")).toBe("scale(-1 1)")
  for (const [zoom, tier] of [[42, "full"], [41, "simple"], [20, "silhouette"], [100, "full"]] as const) {
    await field("zoom").fill(String(zoom))
    await expect.poll(() => subject.getAttribute("data-tier")).toBe(tier)
    expect(await subject.getAttribute("data-pins")).toBe("14")
    expect(await subject.locator("[data-feature=index]").count()).toBe(tier === "full" ? 1 : 0)
    expect(await subject.locator("g[transform^=rotate]").evaluateAll(banks =>
      banks.map(bank => bank.querySelectorAll("[data-feature=lead]").length))).toEqual(tier === "full" ? [1, 6, 1, 6] : [])
  }
})

it("the crystal samples match the parts on the boards", async () => {
  const root = await visit(page, "field-timing-crystal--packages")
  const boards = { Netduino: "netduino-plus-2", Uno: "arduino-uno", H405: "olimex-stm32-h405" } as const
  const drawn = await root.locator("figure").evaluateAll(figures => figures.map(figure => ({
    title: figure.querySelector("figcaption")!.textContent!,
    form: figure.querySelector("[data-form]")!.getAttribute("data-form"),
    print: [...figure.querySelectorAll("[data-feature=print]")].map(node => node.textContent),
  })))
  const underside = ["H405 Q2"]
  for (const { title, form, print } of drawn) {
    const [board, ref] = title.split(" ") as [keyof typeof boards, string]
    const part = layouts[boards[board]].parts.find(part => part.ref === ref)
    if (underside.includes(title)) {
      expect.soft(part, title + " sits under the board").toBeUndefined()
      continue
    }
    expect.soft({ title, form, print }).toEqual({ title, form: part?.kind === "Crystal" && part.form, print: part?.kind === "Crystal" && part.print ? [part.print.first] : [] })
  }
})

it("the crystal page draws each board's own housing and print", async () => {
  const root = await visit(page, "field-timing-crystal--packages")
  const samples = root.locator("figure")
  expect(await samples.locator("figcaption").allTextContents()).toEqual(["Netduino Y1", "Uno Y1", "H405 Q1", "Uno Y2", "H405 Q2"])
  expect(await samples.locator("[data-form]").evaluateAll(nodes => nodes.map(node => node.getAttribute("data-form"))))
    .toEqual(["SMD metal", "Metal", "Metal with leads", "Ceramic", "Cylindrical"])
  expect(await samples.locator("[data-feature=print]").allTextContents()).toEqual(["250", "8.000"])
  const first = samples.first().locator("[data-feature=case]")
  const oval = samples.nth(1).locator("[data-feature=case]")
  const radius = async (node: typeof first) => Number(await node.getAttribute("rx")) / Number(await node.getAttribute("height"))
  expect(await radius(oval)).toBeGreaterThan(await radius(first))
})
