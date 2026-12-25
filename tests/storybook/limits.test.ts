import { chromium, type Browser, type Page } from "playwright"
import { afterAll, beforeAll, expect, it } from "vitest"
import { entries, openPage, readStory, settled, visit } from "./library"
import { revealPartFields } from "./review"
import { visible } from "./parameters"

let browser: Browser
let page: Page
const errors: string[] = []
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser)
  page.on("pageerror", e => errors.push(e.message))
})
afterAll(async () => browser?.close())

for (const [control, id, key, changed, original] of [
  ["NumberControl", "contacts-solderbridge", "height", 60, 1.52],
  ["RangeControl", "packages-icpackage", "zoom", 42, 100],
] as const) {
  it(`Storybook 11 ${control} commits a repeated input after blur restores its old value`, async () => {
    const docs = await visit(page, `field-${id}--docs`)
    const field = docs.locator(`.field-controls input[name="${key}"]`)
    const changes = await page.evaluateHandle(key => {
      type Update = { updatedArgs: Record<string, number> }
      const preview = window as unknown as {
        __STORYBOOK_ADDONS_CHANNEL__: { on: (type: string, handler: (event: Update) => void) => void }
      }
      const values: number[] = []
      preview.__STORYBOOK_ADDONS_CHANNEL__.on("updateStoryArgs", ({ updatedArgs }) => {
        if (key in updatedArgs) values.push(updatedArgs[key])
      })
      return values
    }, key)
    const display = () => key === "height"
      ? docs.locator('.sb-story [data-feature="case"]').getAttribute("height")
      : docs.locator(".sb-story [data-ic-package]").getAttribute("data-tier")
    await field.fill(String(changed))
    await expect.poll(display).toBe(key === "height" ? "60" : "simple")
    await field.blur()
    await field.evaluate((input: HTMLInputElement, previous) => {
      input.value = String(previous)
      input.focus()
      input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: input.value }))
    }, original)
    await expect.poll(display).toBe(key === "height" ? "1.52" : "full")
    await field.blur()
    await expect.poll(() => field.inputValue()).toBe(String(original))
    expect(await changes.jsonValue()).toEqual([changed, original])
  })
}

it("a number keeps its new value after blur while an animation still runs on the page", async () => {
  const docs = await visit(page, "field-contacts-solderbridge--docs")
  const field = docs.locator('.field-controls input[name="height"]')
  await page.evaluate(() => { document.body.animate([{ opacity: .99 }, { opacity: 1 }], 10_000) })
  const shown = await field.evaluateHandle((input: HTMLInputElement) => {
    const values: string[] = []
    input.addEventListener("blur", () => {
      const read = () => {
        values.push(input.value)
        requestAnimationFrame(read)
      }
      requestAnimationFrame(read)
    }, { once: true })
    return values
  })
  await field.fill("60")
  await field.blur()
  await expect.poll(async () => (await shown.jsonValue()).length).toBeGreaterThan(20)
  expect([...new Set(await shown.jsonValue())]).toEqual(["60"])
})

it("a caption typed right after a reset survives the end of the page's animations", async () => {
  const docs = await visit(page, "field-contacts-solderbridge--docs")
  const field = docs.locator('.field-controls [name="caption"]')
  const label = docs.locator('.sb-story [data-feature="label"]')
  await field.fill("OLD")
  await expect.poll(() => label.textContent()).toBe("OLD")
  await settled(page)
  const quiet = await page.evaluateHandle(() => {
    const animation = document.body.animate([{ opacity: .99 }, { opacity: 1 }], 1500)
    const state = { animated: false }
    void animation.finished.then(() => { state.animated = true })
    return state
  })
  await docs.getByRole("button", { name: "Reset controls" }).click()
  await expect.poll(() => label.textContent()).toBe("BOOT0")
  await field.fill("REF")
  const typed = await field.elementHandle()
  await expect.poll(async () => (await quiet.jsonValue()).animated).toBe(true)
  await settled(page)
  expect(await typed!.evaluate(node => node.isConnected)).toBe(true)
  expect(await field.inputValue()).toBe("REF")
  expect(await label.textContent()).toBe("REF")
})

const parts = entries.filter(e => e.type === "docs" && /^Field\/(?!Symbols\/|Assemblies\/)/.test(e.title))
for (const id of parts.map(e => e.id.slice("field-".length, -"--docs".length))) {
  it(`part standard: ${id} survives both numeric limits, an empty field, and a second edit`, async () => {
    errors.length = 0
    await visit(page, "field-" + id + "--playground")
    const { types, args } = await readStory(page)
    const docs = await visit(page, "field-" + id + "--docs")
    const start = { ...args, ...await revealPartFields(docs) }
    const preview = docs.locator(".sb-story")
    const boardSize = id === "boards-pcb" ? await page.evaluateHandle(() => {
      type Update = { storyId: string; args: { width: number; height: number } }
      const preview = window as unknown as {
        __STORYBOOK_ADDONS_CHANNEL__: { on: (type: string, listener: (event: Update) => void) => void }
      }
      const size: Partial<Update["args"]> = {}
      preview.__STORYBOOK_ADDONS_CHANNEL__.on("storyArgsUpdated", ({ storyId, args }) => {
        if (storyId === "field-boards-pcb--playground") Object.assign(size, { width: args.width, height: args.height })
      })
      return size
    }) : undefined
    const groups = await docs.locator(".ref-fields .ref-heading button").all()
    const seen = new Set<string>()
    const numeric = new Map(Object.entries(types).flatMap(([key, { control, table }]) => {
      const { type, min, max, step = 1 } = control ?? {}
      return (type === "number" || type === "range") && !table?.disable && visible(types, key, start) ?
        [[key, { min, max, step, value: Number(start[key]) }] as const] : []
    }))
    for (const group of groups.length ? groups : [null]) {
      await group?.click()
      const fields = docs.locator('.field-controls input:is([type="range"],[type="number"])')
      for (const input of await fields.all()) {
        const key = (await input.getAttribute("name"))!
        seen.add(key)
        const limits = numeric.get(key)
        if (!limits) throw Error("Unreviewed numeric field: " + key)
        const values = [limits.min ?? limits.value - limits.step, limits.max ?? limits.value + limits.step, limits.value]
        if (await input.getAttribute("type") === "number") {
          await input.fill("")
          await input.blur()
          await expect.poll(() => input.inputValue(), { message: key }).not.toBe("")
        }
        for (const value of values) {
          await input.fill(String(value))
          const link = ["contacts-solderbridge", "contacts-zeroohmlink", "contacts-zeroohmselector"].includes(id)
          const dimension = key === "width" || key === "height"
          const board = dimension && boardSize
          const axis = dimension && (link || id === "controls-pushbutton") ? key :
            key === "capWidth" ? "width" : key === "capHeight" ? "height" : undefined
          const radius = id === "boards-pcb" && key === "radius"
          const actuator = key === "capWidth" || key === "capHeight"
          const expected = actuator ? Math.min(6, value) : value
          const sample = async () => {
            const control = await input.inputValue()
            const result = [control === "" ? null : Number(control)]
            if (board) {
              const box = await preview.locator("[data-pcb]").getAttribute("viewBox")
              result.push(Number(box?.split(" ")[key === "width" ? 2 : 3]), (await board.jsonValue())[key] ?? null)
            }
            if (axis) {
              const shape = preview.locator(actuator ? "[data-feature=cap]" : "[data-feature=case]")
              result.push(Number(await shape.getAttribute(axis)))
            }
            if (radius) {
              const path = await preview.locator("[data-perimeter]").getAttribute("d")
              result.push(Number(path?.match(/^M([^ ]+) /)?.[1]))
            }
            return result
          }
          const target = board ? [expected, expected, expected] : axis || radius ? [expected, expected] : [expected]
          if (axis || radius) await expect.poll(async () => (await sample())[1], { interval: 30, message: key }).toBe(expected)
          await input.blur()
          await expect.poll(sample, { interval: 30, message: key }).toEqual(target)
          expect.soft(await preview.innerHTML(), key).not.toMatch(/NaN|Infinity|(?:Type|Range|Reference)Error:/)
          expect.soft(await preview.locator("svg").count(), key).toBeGreaterThan(0)
        }
      }
    }
    expect([...seen].sort()).toEqual([...numeric.keys()].sort())
    expect(errors).toEqual([])
  })
}
