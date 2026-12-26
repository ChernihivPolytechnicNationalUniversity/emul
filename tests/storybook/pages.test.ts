import { chromium, type Browser, type Page } from "playwright"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { guides } from "../../src/docs/component-guides"
import { catalogue } from "./catalogue"
import { entries, openPage, visit } from "./library"
import { visible, type Settings } from "./parameters"
import { controlGroups, readPage, review } from "./review"
import { settled, trackRenders } from "./settled"

let browser: Browser
let page: Page
const errors: string[] = []
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser)
  await trackRenders(page)
  page.on("pageerror", error => errors.push(error.message))
})
afterAll(async () => browser?.close())

it("lists every published component once under its sidebar group and skips empty groups", async () => {
  const intro = await visit(page, "introduction--docs")
  for (const section of ["Field", "UI"]) {
    const docs = entries.filter(e => e.type === "docs" && e.title.startsWith(section + "/"))
    const groups = intro.locator("section").filter({ has: page.getByRole("heading", { name: section, exact: true }) })
    expect(await groups.locator("dt").allTextContents()).toEqual([...new Set(docs.map(e => e.title.split("/")[1]))])
    const actual = await groups.locator("dl > div").evaluateAll(rows => rows.flatMap(row =>
      Array.from(row.querySelectorAll("a"), link => [row.querySelector("dt")?.textContent, link.textContent, new URL(link.href).searchParams.get("path")])))
    expect(actual).toEqual(docs.map(e => [...e.title.split("/").slice(1), "/docs/" + e.id]))
  }
})

it("flags empty, redundant and long prose for editing", () => {
  expect(review("")).toContain("empty text")
  expect(review("boolean")).toContain("type instead of behaviour")
  expect(review("Move the the pin.")).toContain("repeated word")
  expect(review("Move • Reset")).toContain("bullet separator")
  expect(review("One. Two. Three. Four. Five. Six.")).toContain("6 sentences in a paragraph")
  const phrase = "Change the board width to eighty millimetres and measure the distance between the centre of the first opening and the right edge of the board."
  expect(review(phrase)).toEqual([])
  expect(review("Now " + phrase)).toContain("26 words in a sentence")
})

const liveSettings = (storyId: string) => page.evaluate(async storyId => {
  const { storyStoreValue: store } = (window as never as { __STORYBOOK_PREVIEW__: { storyStoreValue: { args: { get(id: string): object }; loadStory(o: { storyId: string }): Promise<{ argTypes: object }> } } }).__STORYBOOK_PREVIEW__
  const { argTypes } = await store.loadStory({ storyId })
  return JSON.parse(JSON.stringify({ types: argTypes, args: store.args.get(storyId) })) as Settings
}, storyId)

async function selectsHiddenByTheirCondition(storyId: string) {
  const { types, args } = await liveSettings(storyId)
  const shown = await page.locator(".field-controls select").evaluateAll(all => all.map(select => select.id))
  return Object.keys(types).filter(key => shown.some(id => id.endsWith(`-${storyId}-${key}`)) && !visible(types, key, args))
}

const vague = /^(?:here|click here|this|link|more|read more|details|see)?$/i
function misdirected(path: string | null, text: string) {
  const target = entries.find(e => "/" + e.type + "/" + e.id === path)
  if (!target) return "missing page " + path
  if (vague.test(text)) return "vague link text " + text
  const names = (e: typeof target) => e.type === "story" ? [e.name] : [e.title.split("/").at(-1)!]
  if (!names(target).includes(text) && entries.some(e => names(e).includes(text))) return `${text} opens ${names(target)[0]}`
}
for (const id of Object.keys(catalogue)) {
  const { title, examples } = catalogue[id]
  const stories = Object.entries(examples)
  const controls = guides[title.split("/").at(-1)!]?.controls ?? {}
  const hasControls = Object.keys(controls).length > 0

  describe(title, () => {
    if (hasControls) it("keeps the preview usable through every select option and clearing the selection", async () => {
      errors.length = 0
      const article = await visit(page, id + "--docs")
      const preview = article.locator(".ref-preview .sb-story")
      const check = async () => {
        expect(await preview.locator("svg, button").count()).toBeGreaterThan(0)
        expect(await preview.innerText()).not.toMatch(/(?:Type|Range|Reference)?Error:|NaN|Infinity/)
        expect(errors).toEqual([])
      }
      const applied = async () => {
        await settled(page)
        await expect.poll(() => selectsHiddenByTheirCondition(id + "--playground")).toEqual([])
      }
      const groups = await article.locator(".ref-fields .ref-heading button").all()
      for (const group of groups.length ? groups : [null]) {
        await group?.click()
        for (const select of await article.locator(".field-controls select").all()) {
          const initial = await select.inputValue()
          const values = await select.locator("option[value]").evaluateAll(options => options.map(o => (o as HTMLOptionElement).value))
          expect(values).toContain(initial)
          for (const value of values) {
            await select.selectOption(value)
            await expect.poll(() => select.inputValue()).toBe(value)
            await check()
          }
          if (await select.locator("option:not([value])").count()) {
            await select.selectOption({ index: 0 })
            await check()
            await expect.poll(() => select.inputValue(), { timeout: 5000 }).toBe(initial)
            await applied()
          }
          const another = values.find(value => value !== initial)
          if (another) {
            await select.selectOption(another)
            await applied()
            expect(await select.inputValue()).toBe(another)
          }
          await check()
        }
      }
    })

    for (const theme of ["light", "dark"]) it(`keeps layout, text, links and controls in ${theme}`, async () => {
      errors.length = 0
      const content = await visit(page, id + "--docs", theme)
      const article = content.locator("article.ref-page")
      await article.locator(":scope > .ref-intro").waitFor()
      expect(await page.locator("html").evaluate(el => el.classList.contains("dark"))).toBe(theme === "dark")
      expect(await content.locator("h1").allTextContents()).toEqual([id === "introduction" ? "εmul components" : title.split("/").at(-1)])
      expect(await content.locator("h3,h4,h5,h6").count()).toBe(0)
      expect(await article.evaluate(el => {
        const type = (element: Element) => {
          const style = getComputedStyle(element)
          return [style.fontSize, style.lineHeight]
        }
        return {
          body: type(el), heading: type(el.querySelector("h1")!), intro: type(el.querySelector(".ref-intro")!),
          subheadings: [...new Set([...el.querySelectorAll("h2")].map(h => type(h).join("/")))],
          sections: [...new Set([...el.querySelectorAll(":scope > section")].map(s => getComputedStyle(s).marginTop))],
        }
      }), "Carbon body-01, heading-04, body-02, heading-03 and spacing-06").toEqual({
        body: ["14px", "20px"], heading: ["28px", "36px"], intro: ["16px", "24px"],
        subheadings: ["20px/28px"], sections: ["24px"],
      })
      const blocks = await article.evaluate(el => Array.from(el.children, child =>
        child.matches("section") ? child.querySelector("h2")?.textContent : child.matches(".ref-preview") ? "Playground" : child.tagName))
      const sections = stories.length ? [...(hasControls ? ["Controls"] : []), "Usage", "Examples"] : blocks.slice(2)
      expect(blocks).toEqual(["H1", "P", ...(stories.length ? ["Playground"] : []), ...sections])
      expect(sections.every(name => name?.trim())).toBe(true)
      expect(new Set(sections).size).toBe(sections.length)
      expect(await content.locator(".sb-story").count()).toBe(stories.length ? 1 : 0)
      if (stories.length) {
        const preview = article.locator(".ref-preview")
        await preview.locator(".sb-story > *").first().waitFor({ state: "attached" })
        expect(await preview.locator(".sb-story").getAttribute("id")).toBe("story--" + id + "--playground")
        expect(await article.locator("nav a").allTextContents()).toEqual(stories.slice(1).map(([, name]) => name))
        const toggle = preview.locator(".docblock-code-toggle")
        expect(await toggle.getAttribute("aria-expanded")).toBe("false")
        await toggle.click()
        const snippet = preview.locator("pre").first()
        await expect.poll(() => snippet.innerText(), { timeout: 10000 }).toMatch(/<[A-Z]\w*/)
        expect(await preview.getByRole("button", { name: "Incomplete code snippet" }).count()).toBe(0)
        await toggle.click()
      }
      const invalid = await article.evaluate(el => {
        const copy = el.cloneNode(true) as HTMLElement
        copy.querySelectorAll('[data-slot="component"], pre, code').forEach(node => node.remove())
        const captions = [copy.textContent, ...Array.from(copy.querySelectorAll("[aria-label]"), node => node.getAttribute("aria-label")!)]
        return captions.filter(text => /[·•‧⋅∙]/u.test(text))
      })
      expect(invalid).toEqual([])
      const unnamed = article.getByRole("button", { name: "", exact: true })
      expect(await unnamed.count()).toBe(0)
      const lines = await readPage(article)
      for (const line of lines) {
        const body = line.slice(line.indexOf(" ") + 1).split(" → ")[0]
        expect.soft(review(body), line).toEqual([])
      }
      const links = await article.locator("a").evaluateAll(nodes => nodes.map(a => {
        if (!(a instanceof HTMLAnchorElement)) throw new Error("Expected an HTML link")
        const url = new URL(a.href)
        return { text: a.innerText.trim(), native: !!a.closest(".sbdocs-preview"), id: url.searchParams.get("id"), rel: a.rel, local: url.origin === location.origin, path: url.searchParams.get("path"), theme: url.searchParams.get("globals"), target: a.target, file: url.pathname }
      }))
      for (const link of links.filter(l => l.local)) {
        if (link.native) {
          expect(link.file).toBe("/iframe.html")
          expect(link.target).toBe("_blank")
          expect(link.id).toBe(id + "--playground")
          expect(link.rel.split(" ")).toContain("noopener")
          continue
        }
        expect.soft(link.target).toBe("_top")
        expect.soft(link.file).toBe("/index.html")
        expect.soft(link.theme).toBe("theme:" + theme)
        expect.soft(misdirected(link.path, link.text), link.path!).toBeUndefined()
      }
      const groups = await controlGroups(article)
      const names = Object.values(controls).flat()
      expect(Object.keys(groups).length).toBe(Object.keys(controls).length)
      if (Object.keys(controls).length > 1) expect(Object.keys(groups).sort()).toEqual(Object.keys(controls).sort())
      for (const row of Object.values(groups).flat()) {
        expect.soft(names, row.name).toContain(row.name)
        expect.soft(review(row.description), row.name).toEqual([])
        expect.soft(row.labelled, row.name).toBe(true)
        expect.soft(row.badges || row.listed, row.name).toBe(false)
      }
      for (const width of [320, 390, 1440]) {
        await page.setViewportSize({ width, height: 800 })
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const misses = await article.evaluate(el => {
          const box = el.getBoundingClientRect()
          const nodes = el.querySelectorAll(":scope > *, nav a, .ref-heading button, .ref-select, .ref-preview .sbdocs-preview, .ref-fields .docblock-argstable")
          return Array.from(nodes).filter(node => {
            const r = node.getBoundingClientRect()
            return r.left < box.left - 1 || r.right > box.right + 1 || (node.matches("nav a, .ref-heading button, .ref-select") && r.height < 24)
          }).map(n => n.className || n.tagName)
        })
        expect.soft(misses, title + " content bounds and targets at " + width).toEqual([])
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        expect.soft(overflow, title + " at " + width).toBeLessThanOrEqual(0)
      }
      expect(errors).toEqual([])
    })
  })
}

it("detects a missing page and a wrong destination behind a valid label", () => {
  expect(misdirected("/story/field-indicators-smdled--detail", "Zoom")).toBeUndefined()
  expect(misdirected("/docs/field-indicators-smdled--docs", "the LED")).toBeUndefined()
  expect(misdirected("/story/field-boards-pcb--profiles", "Zoom")).toContain("opens Board shapes")
  expect(misdirected("/docs/field-boards-gone--docs", "Gone")).toContain("missing page")
  expect(misdirected("/story/field-boards-pcb--profiles", "Compare board outlines")).toBeUndefined()
  expect(misdirected("/docs/field-indicators-smdled--docs", "Inductor")).toContain("opens SmdLed")
  expect(misdirected("/docs/field-indicators-smdled--docs", "here")).toContain("vague")
  expect(misdirected(null, "Nowhere")).toContain("missing page")
})

it("measures token pairs in both themes and computes the normal text threshold from the displayed channels", async () => {
  const colors = await visit(page, "foundations-colors--docs", "dark")
  const rows = colors.locator("tbody tr")
  const luminance = (hex: string) => {
    const rgb = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255)
    const linear = rgb.map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
    return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2]
  }
  for (const [group, count] of [["Text", 12], ["Interface", 7], ["Field", 8], ["Wires", 12]] as const) {
    await colors.getByRole("button", { name: group, exact: true }).click()
    await expect.poll(() => rows.locator(".ref-values").count()).toBe(count * 2)
    const pairs = await rows.evaluateAll(items => items.flatMap(row => {
      const tokens = Array.from(row.querySelectorAll("td:first-of-type code"), el => el.textContent)
      return Array.from(row.querySelectorAll(".ref-colour"), el => {
        const sample = el.querySelector(".ref-swatch")!
        const values = el.querySelector(".ref-values")!
        const ratio = values.querySelector("span")
        return {
          tokens, mode: sample.getAttribute("data-palette"),
          missing: tokens.filter(t => t.startsWith("--") && !getComputedStyle(sample).getPropertyValue(t)),
          colors: Array.from(values.querySelectorAll("code"), el => el.textContent),
          ratio: ratio?.textContent, low: ratio?.getAttribute("data-low"),
        }
      })
    }))
    for (const [index, pair] of pairs.entries()) {
      expect.soft(pair.missing, pair.tokens.join(" ")).toEqual([])
      expect.soft(pair.mode).toBe(index % 2 === 0 ? "light" : "dark")
      expect.soft(pair.colors).toHaveLength(2)
      if (group === "Wires") expect(pair.tokens[1]).toBe(pair.tokens[0] + "-flow")
      if (group !== "Text") {
        expect(pair.ratio).toBeUndefined()
        continue
      }
      const [darker, lighter] = pair.colors.map(luminance).sort((a, b) => a - b)
      const ratio = (lighter + .05) / (darker + .05)
      expect.soft(pair.ratio).toBe(ratio.toFixed(2) + "∶1" + (ratio < 4.5 ? "  Below AA" : ""))
      expect.soft(pair.low).toBe(String(ratio < 4.5))
    }
    if (group === "Text") {
      expect(pairs[0].colors).toEqual(["#0a0a0a", "#ffffff"])
      expect(pairs[1].colors).toEqual(["#fafafa", "#0a0a0a"])
    }
  }
  await colors.getByRole("button", { name: "Text", exact: true }).click()
  await page.evaluate(() => {
    const marker = document.createElement("style")
    marker.textContent = "[data-palette=light] { --foreground: var(--background) }"
    document.head.append(marker)
  })
  await colors.getByRole("button", { name: "Field", exact: true }).click()
  await colors.getByRole("button", { name: "Text", exact: true }).click()
  await expect.poll(() => rows.first().locator(".ref-values span").first().textContent()).toBe("1.00∶1  Below AA")
})

it("measures the interface and scales only the field specimens with zoom", async () => {
  const typography = await visit(page, "foundations-typography--docs")
  const tables = typography.locator("table")
  const ui = tables.first().locator("tbody tr")
  await ui.first().locator("td").nth(4).waitFor()
  const fonts = await ui.evaluateAll(items => items.map(row => {
    const cells = row.querySelectorAll("td")
    const css = getComputedStyle(cells[0].firstElementChild!)
    return { displayed: [...cells].slice(1).map(c => c.textContent), actual: [css.fontFamily.split(",")[0].replaceAll('"', ""), css.fontWeight, css.fontSize, css.lineHeight] }
  }))
  expect(fonts).toHaveLength(5)
  for (const { displayed, actual } of fonts) expect(displayed).toEqual(actual)
  const original = await ui.allTextContents()
  for (const zoom of [50, 100, 150, 200, 300]) {
    await typography.getByRole("combobox", { name: "Field zoom" }).selectOption(String(zoom))
    const measurements = await tables.last().locator("tbody tr").evaluateAll(rows => rows.map(row => {
      const cells = row.querySelectorAll("td")
      return [Number(cells[2].textContent), parseFloat(cells[3].textContent), parseFloat(getComputedStyle(cells[0].firstElementChild!).fontSize)]
    }))
    expect(measurements.map(([cells]) => cells)).toEqual([.44, .28, .32, .4, .29])
    for (const [cells, displayed, computed] of measurements) {
      expect(displayed).toBe(+(cells * 24 * zoom / 100).toFixed(2))
      expect(computed).toBeCloseTo(cells * 24 * zoom / 100, 2)
    }
    expect(await ui.allTextContents()).toEqual(original)
  }
})

it("supports the keyboard sequence in the accessibility guide", async () => {
  const docs = await visit(page, "ui-overlays-popover--docs")
  const trigger = docs.getByRole("button", { name: "Pin details" })
  await trigger.press("Enter")
  const dialog = page.getByRole("dialog", { name: "Pin details" })
  await dialog.waitFor()
  await page.keyboard.press("Escape")
  await dialog.waitFor({ state: "hidden" })
  await expect.poll(() => trigger.evaluate(el => document.activeElement === el)).toBe(true)
})
