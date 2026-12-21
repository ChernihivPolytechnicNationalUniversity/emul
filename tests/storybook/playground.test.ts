import { chromium, type Browser, type Locator, type Page } from "playwright"
import { afterAll, beforeAll, expect, it } from "vitest"
import { entries, openPage, visit } from "./library"
import { revealMountedFields } from "./review"
import { profiles, subjects } from "./part-profiles"

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser)
  await page.addInitScript(() => {
    const events: string[] = []
    Object.assign(window, { automaticInput: events })
    for (const name of ["pointerdown", "click", "keydown", "input", "change", "focusin"]) {
      document.addEventListener(name, event => {
        if (event.target instanceof Element && event.target.closest("#storybook-root, .sb-story")) events.push(name)
      }, true)
    }
  })
})
afterAll(async () => browser?.close())

async function readSettings(root: Locator) {
  const groups = await root.locator(".ref-fields .ref-heading button").all()
  const controls = []
  for (const group of groups.length ? groups : [null]) {
    await group?.click()
    controls.push(...await root.locator(".field-controls tbody tr:not([title])").evaluateAll(rows => rows.map(row => {
      const input = row.querySelector<HTMLInputElement>("input:not([type=hidden]),select,textarea")!
      const key = (input.name || input.id).split("--playground-").at(-1)!
      const { type, value } = input
      if (type === "file") return [key, { type, accept: input.accept }]
      if (type === "checkbox") return [key, input.checked]
      if (type === "textarea") return [key, value]
      if (type === "range" || type === "number") {
        const bound = (v: string) => v === "" ? null : Number(v)
        return [key, { type, value: Number(value), min: bound(input.min), max: bound(input.max), step: bound(input.step) }]
      }
      const options = Array.from(row.querySelectorAll<HTMLInputElement>("option[value],input[type=radio]"), item => item.value)
      return [key, { type, value: row.querySelector<HTMLInputElement>("input:checked")?.value ?? value, options }]
    })))
  }
  expect(new Set(controls.map(([key]) => key)).size).toBe(controls.length)
  return Object.fromEntries(controls)
}

async function initialState(root: Locator) {
  return root.evaluate(async element => {
    const sample = () => ({
      text: (element as HTMLElement).innerText,
      states: Array.from(element.querySelectorAll("[aria-pressed],[data-direction],[data-plugged],[data-shunt],[data-tier],[data-opening]"),
        node => ["aria-pressed", "data-direction", "data-plugged", "data-shunt", "data-tier", "data-opening"].map(key => node.getAttribute(key))),
      animations: element.getAnimations({ subtree: true }).filter(a => a.playState === "running").length,
    })
    const first = sample()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return { first, last: sample(), events: (window as Window & { automaticInput?: string[] }).automaticInput }
  })
}

it("part standard: every registered part has a reviewed independent parameter and primary-view profile", () => {
  const pages = entries.filter(e => e.type === "docs" && /^Field\/(?!Symbols\/|Assemblies\/)/.test(e.title))
  expect(pages.map(e => e.id)).toEqual(Object.keys(profiles).map(key => "field-" + key + "--docs"))
})

for (const { id, title } of entries.filter(e => e.id.endsWith("--playground"))) {
  const key = id.slice("field-".length, -"--playground".length)
  const part = Object.hasOwn(profiles, key) ? key as keyof typeof profiles : undefined
  it(`${title}: Story block and Canvas open the same untouched Playground`, async () => {
    const docs = await visit(page, id.replace("--playground", "--docs"))
    const preview = docs.locator(".sb-story")
    const start = await initialState(preview)
    expect.soft(start.events, "Docs").toEqual([])
    expect.soft(start.first).toEqual(start.last)
    expect.soft(start.last.animations).toBe(0)
    if (part) {
      expect.soft(await preview.locator(subjects[part]).count(), "One component").toBe(1)
      expect.soft(await preview.locator("[data-edge],animate,animateTransform,animateMotion").count()).toBe(0)
      const initial = await readSettings(docs)
      if (subjects[part].startsWith("[data-mounted-part")) {
        const profile = profiles[part]
        const visible = Object.entries(profile).filter(([key]) =>
          !["caption", "labelSize", "side", "gap", "offset", "labelAngle"].includes(key) &&
          ("showPrint" in profile && profile.showPrint || !["first", "second", "printX", "printY", "printAngle", "printScale"].includes(key)))
        expect.soft(initial, "Hidden fields follow their switches").toEqual(Object.fromEntries(visible))
        await revealMountedFields(docs)
        expect.soft(await readSettings(docs), "All optional settings").toEqual({ ...profile, showLabel: true, showPrint: true })
      } else {
        expect.soft(initial, "Controls, choices, units and defaults").toEqual(profiles[part])
      }
    }
    const story = await visit(page, id)
    await page.locator("body.sb-show-main").waitFor()
    const canvas = await initialState(story)
    expect.soft(canvas.events, "Canvas").toEqual([])
    expect.soft(canvas.first).toEqual(canvas.last)
    expect.soft(canvas.last).toEqual(start.last)
    if (part) expect.soft(await story.locator(subjects[part]).count()).toBe(1)
  })
}
