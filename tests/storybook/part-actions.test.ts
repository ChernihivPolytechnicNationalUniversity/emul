import { inspectGroup } from "./review"
import { chromium, type Browser, type Frame, type Page } from "playwright"
import { afterAll, beforeAll, expect, it } from "vitest"
import { choose, entries, openPage, visit } from "./library"
import { storedLogos } from "../../src/schematic/boards/printing"

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser, { hasTouch: true })
})
afterAll(async () => browser?.close())

const field = (key: string) => page.locator(`.field-controls [name="${key}"], .field-controls select[id$="-${key}"]`).first()
const group = (name: string) => inspectGroup(page.locator(".ref-fields"), name)
const reset = () => page.getByRole("button", { name: "Reset controls" }).click()
const preview = () => page.locator(".ref-preview .sb-story")

type StoryPreview = {
  currentRender?: { phase?: string; rerenderEnqueued?: boolean }
  storyStoreValue: { args: { get: (storyId: string) => { pattern?: string } } }
}

const jumperSettled = (story: Page | Frame, chosen?: string) => story.waitForFunction(wanted => {
  const { currentRender, storyStoreValue } = (window as unknown as { __STORYBOOK_PREVIEW__: StoryPreview }).__STORYBOOK_PREVIEW__
  const { pattern } = storyStoreValue.args.get("field-contacts-jumper--playground")
  const drawn = document.querySelector("[data-jumper]")?.getAttribute("data-jumper")
  return currentRender?.phase === "finished" && !currentRender.rerenderEnqueued
    && pattern !== undefined && drawn === pattern && (wanted === undefined || drawn === wanted)
}, chosen)

it("resets a plugged cable even when Storybook has yet to announce the first completed render", async () => {
  const cold = await openPage(browser)
  try {
    await cold.addInitScript(() => {
      type Channel = { emit: (event: string, ...args: unknown[]) => void }
      let current: Channel
      let delayed = 0
      Object.defineProperty(window, "__STORYBOOK_ADDONS_CHANNEL__", {
        configurable: true,
        get: () => current,
        set(channel: Channel) {
          current = channel
          const emit = channel.emit.bind(channel)
          channel.emit = (event, ...args) => {
            if (event === "storyRendered") delayed++
            else emit(event, ...args)
          }
        },
      })
      Object.defineProperty(window, "delayedRenders", { get: () => delayed })
    })
    const root = await visit(cold, "field-connectors-dcconnector--docs")
    const jack = root.locator(".ref-preview [data-dc]")
    await jack.press("Enter")
    await expect.poll(() => jack.getAttribute("data-plugged")).toBe("true")
    await root.getByRole("button", { name: "Reset controls" }).click()
    await expect.poll(() => cold.evaluate(() => Reflect.get(window, "delayedRenders"))).toBeGreaterThan(0)
    await expect.poll(() => jack.getAttribute("data-plugged")).toBe("false")
  } finally {
    await cold.close()
  }
})

it("TemporaryRibbon keeps the selected P15 signal through rotation and zoom until reset", async () => {
  await visit(page, "field-connectors-temporaryribbon--docs")
  const ribbon = preview().locator("[data-ribbon=P15]")
  const last = ribbon.locator('[data-pin="P15-40"]')
  await last.tap()
  await expect.poll(() => preview().locator("output").innerText()).toMatch(/P15-40.*TP_INT.*PD7/)
  for (const degrees of [90, 180, 270, 0]) {
    await choose(page.getByRole("radio", { name: String(degrees), exact: true }))
    await expect.poll(() => last.evaluate((pin: SVGGElement) => {
      const matrix = pin.getScreenCTM()!
      return Math.round(Math.atan2(matrix.b, matrix.a) * 180 / Math.PI + 360) % 360
    })).toBe(degrees)
    expect(await last.getAttribute("aria-pressed")).toBe("true")
  }
  await field("zoom").fill("5")
  await expect.poll(() => ribbon.locator("text").count()).toBe(0)
  expect(await ribbon.getByRole("button").count()).toBe(40)
  await last.press("Space")
  await expect.poll(() => preview().locator("output").count()).toBe(0)
  await last.press("Enter")
  await expect.poll(() => last.getAttribute("aria-pressed")).toBe("true")
  await reset()
  await expect.poll(() => ribbon.locator("[data-pin] text").count()).toBe(40)
  expect(await last.getAttribute("aria-pressed")).toBe("false")
})

for (const [kind, initial] of [["usb", true], ["dc", false]] as const) {
  it(`WCAG keyboard and pointer: ${kind} keeps the cable through kind, edge and zoom edits, then resets`, async () => {
    await visit(page, `field-connectors-${kind}connector--docs`)
    const jack = preview().locator(`[data-${kind}]`)
    const plugged = () => jack.getAttribute("data-plugged")
    expect(await jack.getAttribute("role")).toBe("button")
    expect(await jack.getAttribute("tabindex")).toBe("0")
    expect(await plugged()).toBe(String(initial))
    for (const action of [() => jack.press("Space"), () => jack.press("Enter"), () => jack.tap()]) {
      const before = await plugged()
      await action()
      await expect.poll(plugged).toBe(String(before !== "true"))
      expect(await jack.getAttribute("aria-pressed")).toBe(await plugged())
    }
    const selected = kind === "usb" ? "mini-b" : "dc35135"
    await field("connector").selectOption(selected)
    await expect.poll(() => jack.getAttribute("data-" + kind)).toBe(selected)
    const pose = () => jack.locator("g[transform]").first().getAttribute("transform")
    const first = await pose()
    await choose(page.getByRole("radio", { name: "top" }))
    await expect.poll(pose).not.toBe(first)
    const oriented = await pose()
    await field("zoom").fill("80")
    await expect.poll(pose).not.toBe(oriented)
    expect(await plugged()).toBe(String(!initial))
    await reset()
    await expect.poll(() => Promise.all([plugged(), pose(), field("zoom").inputValue(), field("connector").inputValue()]),
      { timeout: 5000 }).toEqual([String(initial), first, "100", kind === "usb" ? "usb-c" : "dc5521"])
    await jack.click()
    await expect.poll(plugged).toBe(String(!initial))
  })
}

for (const theme of ["light", "dark"]) {
  it(`Nucleo and Discovery B1, Uno RESET: independent actuator colours and print in ${theme}`, async () => {
    await visit(page, "field-controls-pushbutton--docs", theme)
    await group("Actuator")
    expect(await field("capColor").count()).toBe(1)
    const button = preview().locator("[data-push-button]")
    const cap = button.locator('[data-feature="cap"]')
    const paint = () => cap.evaluate(node => getComputedStyle(node).fill)
    const contrast = () => cap.evaluate(node => {
      const context = document.createElement("canvas").getContext("2d")!
      const luminance = (element: Element) => {
        context.fillStyle = getComputedStyle(element).fill
        context.fillRect(0, 0, 1, 1)
        const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, channel => channel / 255)
          .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
        return .2126 * r + .7152 * g + .0722 * b
      }
      const a = luminance(node)
      const b = luminance(node.parentElement!.querySelector("text")!)
      return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
    })
    const colors = new Set([await paint()])
    expect(await contrast(), "Ink").toBeGreaterThanOrEqual(4.5)
    for (const color of ["Blue", "Ivory"]) {
      const before = await paint()
      await field("capColor").selectOption(color)
      await expect.poll(paint).not.toBe(before)
      colors.add(await paint())
      await button.focus()
      await page.keyboard.down("Space")
      await expect.poll(() => button.getAttribute("aria-pressed")).toBe("true")
      expect(await button.locator("text").textContent()).toBe("A")
      expect(await contrast(), color).toBeGreaterThanOrEqual(4.5)
      await page.keyboard.up("Space")
      await expect.poll(() => button.getAttribute("aria-pressed")).toBe("false")
    }
    expect(colors.size).toBe(3)
    await reset()
    await expect.poll(() => field("capColor").inputValue()).toBe("Ink")
  })
}

for (const [id, tab, toggle, key, mark] of [
  ["controls-pushbutton", "Print", "showPrint", "first", "[data-feature=print]"],
  ["controls-pushbutton", "Label", "showLabel", "caption", "[data-feature=label]"],
  ["contacts-jumper", "Label", "showLabel", "caption", "[data-feature=label]"],
  ["controls-joystick", "Markings", "showLabels", "upLabel", "[data-id=up] text"],
  ["indicators-bicolourled", "Label", "showLabel", "label", "[data-feature=label]"],
  ["indicators-smdled", "Label", "showLabel", "label", "[data-feature=label]"],
]) {
  it(`conditional controls: ${id} restores ${key} across group changes and accepts another edit`, async () => {
    await visit(page, "field-" + id + "--docs")
    expect(await page.locator(`tr[title="Hide ${tab} items"]`).count()).toBe(1)
    await group(tab)
    expect(await field(toggle).count()).toBe(1)
    const printed = preview().locator(mark)
    await field(key).fill("RT")
    await expect.poll(() => printed.allTextContents()).toEqual(["RT"])
    await field(toggle).press("Space")
    await expect.poll(() => field(key).count()).toBe(0)
    await expect.poll(() => printed.count()).toBe(0)
    await group("View")
    await group(tab)
    await field(toggle).press("Space")
    await expect.poll(() => printed.allTextContents()).toEqual(["RT"])
    expect(await field(key).inputValue()).toBe("RT")
    await field(key).fill("IO")
    await expect.poll(() => printed.allTextContents()).toEqual(["IO"])
  })
}

it("W3C SVG image mode: only static logo files render, with independent size and a reversible local selection", async () => {
  const id = "field-boards-boardlogo--docs"
  expect(entries.some(e => e.id === id)).toBe(true)
  await visit(page, id)
  const file = page.locator(".field-controls input[type=file]")
  const upload = (body: string) => file.setInputFiles({
    name: "mark.svg", mimeType: "image/svg+xml",
    buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 10">${body}</svg>`),
  })
  const image = preview().locator("image")
  for (const source of ['<animate attributeName="x"/>', '<script/>', '<foreignObject/>', '<path onclick=""/>', '<image href="remote.svg"/>', '<style/>']) {
    await upload(source)
    await expect.poll(() => preview().getByRole("alert").count()).toBe(1)
    expect(await image.count()).toBe(0)
  }
  await upload('<path d="M0 0H30V10Z"/>')
  await expect.poll(() => image.count()).toBe(1)
  expect(await image.getAttribute("href")).toMatch(/^data:image\/svg\+xml/)
  expect(await preview().getByRole("alert").count()).toBe(0)
  await field("symbolHeight").fill("6")
  await expect.poll(() => image.getAttribute("height")).toBe("6")
  expect(await image.getAttribute("width")).toBe("18")
  await reset()
  await expect.poll(() => image.count()).toBe(0)
  await expect.poll(() => file.inputValue()).toBe("")
  expect(await preview().locator("[data-silk-role=logo] path").count()).toBe(1)
})

it("every logo a board may print can be chosen on its page and draws its own emblem at the same height", async () => {
  await visit(page, "field-boards-boardlogo--docs")
  await reset()
  const choice = field("logo")
  await choice.waitFor()
  const options = await choice.locator("option[value]").evaluateAll(all => all.map(o => (o as HTMLOptionElement).label))
  expect(options.length).toBe(Object.keys(storedLogos).length + 1)
  const mark = preview().locator("[data-silk-role=logo]")
  const seen = new Set<string>()
  const heights: number[] = []
  for (const label of options) {
    await choice.selectOption({ label })
    await expect.poll(async () => seen.has(await mark.innerHTML())).toBe(false)
    seen.add(await mark.innerHTML())
    heights.push((await mark.boundingBox())!.height)
  }
  expect(seen.size).toBe(options.length)
  expect(Math.max(...heights) / Math.min(...heights)).toBeLessThan(1.1)
  await reset()
  await expect.poll(() => choice.evaluate(s => (s as HTMLSelectElement).selectedOptions[0].label)).toBe("εmul")
})

it("Storybook manager: a bounce comparison lives outside Playground and restores the selected limit and cycle", async () => {
  await page.goto("http://storybook.test/index.html?path=/story/field-controls-joystick--bounce")
  const story = page.frameLocator("#storybook-preview-iframe").locator("#storybook-root")
  const transitions = () => story.locator("[data-edge]").evaluateAll(traces => traces.map(trace => Number(trace.getAttribute("data-transitions"))))
  const limit = page.locator("#control-bounceMs")
  const cycle = page.locator("#control-cycle")
  await story.locator("[data-edge]").first().waitFor()
  expect((await transitions()).every(n => n >= 7 && n % 2 === 1)).toBe(true)
  await limit.fill("12")
  await cycle.fill("7")
  await cycle.blur()
  await expect.poll(() => story.innerText()).toContain("12 ms")
  await page.locator("#control-bounce").press("Space")
  await expect.poll(transitions).toEqual([1, 1])
  await expect.poll(() => limit.count()).toBe(0)
  expect(await cycle.count()).toBe(0)
  await page.locator("#control-bounce").press("Space")
  await expect.poll(() => limit.inputValue()).toBe("12")
  expect(await cycle.inputValue()).toBe("7")
  expect((await transitions()).every(n => n >= 7 && n % 2 === 1)).toBe(true)
})

it("Storybook manager: clear, reselect, operate and reset the same jumper repeatedly", async () => {
  await page.goto("http://storybook.test/index.html?path=/story/field-contacts-jumper--playground")
  const story = page.frameLocator("#storybook-preview-iframe").locator("#storybook-root")
  const layout = page.locator("#control-pattern")
  await story.locator("[data-jumper]").waitFor({ timeout: 20000 })
  const selection = () => Promise.all([
    story.locator("[data-jumper]").getAttribute("data-jumper"),
    layout.inputValue(),
  ])
  const frame = page.frames().find(f => f.url().includes("iframe.html"))!
  for (const choice of ["Dual selector", "Pair", "Power block"]) {
    await layout.selectOption(choice)
    await jumperSettled(frame, choice)
    await expect.poll(selection).toEqual([choice, choice])
    await layout.selectOption({ index: 0 })
    await jumperSettled(frame, "Three posts")
    await expect.poll(selection).toEqual(["Three posts", "Three posts"])
    await story.getByRole("button", { name: "Posts 2–3" }).click()
    const fitted = () => story.locator("[data-shunt]").getAttribute("data-shunt")
    await expect.poll(fitted).toBe("2-3")
    await page.getByRole("button", { name: "Reset controls", exact: true }).click()
    await expect.poll(fitted).toBe("1-2")
    expect(await selection()).toEqual(["Three posts", "Three posts"])
  }
})

it("a layout chosen right after clearing the select survives the pending return to its default", async () => {
  const story = await visit(page, "field-contacts-jumper--playground")
  const jumper = story.locator("[data-jumper]")
  for (const pattern of ["Dual selector", "Pair", "Power block"]) for (const delay of [0, 10, 40]) {
    await page.evaluate(async ({ pattern, delay }) => {
      type Channel = { emit: (event: string, update: object) => void }
      const channel = (window as unknown as { __STORYBOOK_ADDONS_CHANNEL__: Channel }).__STORYBOOK_ADDONS_CHANNEL__
      const choose = (value?: string) => channel.emit("updateStoryArgs", { storyId: "field-contacts-jumper--playground", updatedArgs: { pattern: value } })
      choose()
      await new Promise(resolve => setTimeout(resolve, delay))
      choose(pattern)
    }, { pattern, delay })
    await jumperSettled(page)
    expect.soft(await jumper.getAttribute("data-jumper"), pattern + " after " + delay + " ms").toBe(pattern)
  }
})

for (const [part, board, selector, attribute, held, idle] of [
  ["pushbutton", "arduino-uno", "[data-push-button]", "aria-pressed", "true", "false"],
  ["joystick", "open-board", ".joystick", "data-direction", "center", "neutral"],
]) {
  for (const example of ["docs", "playground", board]) {
    for (const theme of ["light", "dark"]) {
      it(`WCAG C45: ${part} ${example} in ${theme} shows keyboard focus on the case and no pointer halo`, async () => {
        const root = await visit(page, `field-controls-${part}--${example}`, theme)
        await expect.poll(() => page.locator("html").evaluate(el => el.classList.contains("dark"))).toBe(theme === "dark")
        const control = root.locator(selector)
        const state = () => control.getAttribute(attribute)
        const frame = () => control.evaluate(node => {
          const svg = node.closest("svg")!
          const body = getComputedStyle(node.querySelector('[data-feature="case"], [data-joystick-case]')!)
          return {
            outlines: [node, svg].map(el => getComputedStyle(el).outlineStyle),
            shadows: [node, svg].map(el => getComputedStyle(el).boxShadow),
            stroke: body.stroke, width: body.strokeWidth, effect: body.vectorEffect,
          }
        })
        const rest = await frame()
        expect(rest.outlines).toEqual(["none", "none"])
        expect(rest.shadows).toEqual(["none", "none"])
        await control.hover()
        await page.mouse.down()
        await expect.poll(state).toBe(held)
        const pressed = await frame()
        await page.mouse.up()
        await expect.poll(state).toBe(idle)
        expect.soft(pressed, "mouse held").toEqual(rest)
        expect.soft(await frame(), "mouse released").toEqual(rest)
        await control.tap()
        expect.soft(await frame(), "touch released").toEqual(rest)
        await page.keyboard.down("Space")
        await expect.poll(state).toBe(held)
        const keyboard = await frame()
        await page.keyboard.up("Space")
        await expect.poll(state).toBe(idle)
        const foreground = await page.evaluate(() => {
          const sample = document.createElement("span")
          sample.style.color = "var(--foreground)"
          document.body.append(sample)
          const color = getComputedStyle(sample).color
          sample.remove()
          return color
        })
        expect.soft(keyboard).toEqual({ ...rest, stroke: foreground, width: "2px", effect: "non-scaling-stroke" })
        expect.soft(keyboard.stroke).not.toBe(rest.stroke)
        expect.soft(keyboard.stroke).not.toBe("none")
        expect.soft(await frame(), "keyboard released").toEqual(keyboard)
        await control.click()
        expect.soft(await frame(), "mouse after keyboard").toEqual(rest)
        await page.keyboard.press("Tab")
        await page.keyboard.press("Shift+Tab")
        expect(await control.evaluate(node => node === document.activeElement)).toBe(true)
        expect(await frame(), "tab focus").toEqual(keyboard)
      })
    }
  }
}

it("WCAG pointer cancellation: momentary controls release on loss of capture and ignore secondary clicks", async () => {
  for (const [name, selector, key, idle, held] of [
    ["pushbutton", "[data-push-button]", "aria-pressed", "false", "true"],
    ["joystick", ".joystick", "data-direction", "neutral", "center"],
  ]) {
    await visit(page, "field-controls-" + name + "--docs")
    const control = preview().locator(selector)
    const state = () => control.getAttribute(key)
    await control.click({ button: "right" })
    expect(await state()).toBe(idle)
    await control.hover()
    await page.mouse.down()
    await expect.poll(state).toBe(held)
    await control.evaluate(node => node.releasePointerCapture(1))
    await page.mouse.move(1, 1)
    await expect.poll(state).toBe(idle)
    await page.mouse.up()
    await control.focus()
    await page.keyboard.down("Enter")
    await expect.poll(state).toBe(held)
    await control.blur()
    await expect.poll(state).toBe(idle)
    await page.keyboard.up("Enter")
  }
})

it("KiCad graphic objects: moving a line in a composition leaves the caption and SVG logo in place", async () => {
  const id = "field-boards-boardline--combined"
  expect(entries.some(e => e.id === id)).toBe(true)
  await page.goto("http://storybook.test/index.html?path=/story/" + id)
  const story = page.frameLocator("#storybook-preview-iframe").locator("#storybook-root")
  const at = (role: string) => story.locator(`[data-silk-role="${role}"]`).getAttribute("transform")
  await story.locator('[data-silk-role="line"]').waitFor({ timeout: 20000 })
  const [logo, text, line] = await Promise.all(["logo", "legend", "line"].map(at))
  await page.locator("#control-dx").fill("2")
  await expect.poll(() => at("line")).not.toBe(line)
  expect(await at("logo")).toBe(logo)
  expect(await at("legend")).toBe(text)
  await page.locator("#control-showLine").press("Space")
  await expect.poll(() => story.locator("[data-silk-role=line]").count()).toBe(0)
  expect(await at("logo")).toBe(logo)
  expect(await at("legend")).toBe(text)
})

it("Pin Controls: all connections affect the same terminal and repeated reset clears direct state and labels", async () => {
  const docs = await visit(page, "field-contacts-pin--docs")
  const kind = docs.getByRole("combobox", { name: "Contact type" })
  const state = docs.getByRole("combobox", { name: "Connection" })
  const terminal = preview().locator("figure")
  const wires = terminal.locator("[data-wire]")
  const marker = terminal.locator("[data-marker]")
  await kind.selectOption({ label: "Digital" })
  await state.selectOption("1 wire")
  await expect.poll(() => marker.getAttribute("stroke")).toBe("var(--wire-black)")
  expect(await wires.count()).toBe(1)
  expect(await terminal.locator("[data-nc], [data-junction]").count()).toBe(0)
  for (const count of [2, 3]) {
    await state.selectOption(count + " wires")
    await expect.poll(() => wires.count()).toBe(count)
    expect(await terminal.locator("[data-pin-junction]").count()).toBe(1)
  }
  await state.selectOption("Contact")
  await expect.poll(() => marker.getAttribute("class")).toContain("fill-foreground")
  expect(await wires.count()).toBe(0)
  for (const label of ["Node", "Analog"]) {
    await kind.selectOption({ label })
    await state.selectOption("Free")
    await field("label").fill("TEST")
    await reset()
    await expect.poll(() => terminal.locator("[data-nc]").count()).toBe(1)
    await expect.poll(() => field("label").inputValue()).toBe("")
    await expect.poll(() => field("secondaryLabel").count()).toBe(0)
    await field("label").fill("NRST")
    await expect.poll(() => field("secondaryLabel").inputValue()).toBe("")
    await reset()
    await expect.poll(() => field("label").inputValue()).toBe("")
    expect(await state.inputValue()).toBe("Free")
    await expect.poll(() => kind.inputValue()).toBe("NC")
  }
})

it.each<[string, (line: { left: number; right: number }) => number]>([
  ["right", line => line.left],
  ["left", line => line.right],
  ["top", line => (line.left+line.right)/2],
  ["bottom", line => (line.left+line.right)/2],
])("both lines of a pin name on the %s are aligned by their visible letters", async (side, edge) => {
  const docs = await visit(page, "field-contacts-pin--docs")
  await docs.getByRole("combobox", { name: "Contact type" }).selectOption({ label: "Node" })
  await expect.poll(() => field("secondaryLabel").inputValue()).toBe("10k→GND")
  await choose(docs.getByRole("radio", { name: side, exact: true }))
  const name = preview().locator("text:has([data-secondary-label])").first()
  await expect.poll(() => name.getAttribute("text-anchor")).toBe({ right: "start", left: "end" }[side] ?? "middle")
  const [first, second] = await name.evaluate(node => window.inkLines(node as SVGTextElement))
  expect([first.text, second.text]).toEqual(["RTCK", "10k→GND"])
  expect(await name.textContent()).toBe("RTCK 10k→GND")
  expect(Math.abs(edge(first)-edge(second))).toBeLessThan(.15*first.size)
})

it("BicolourLed keeps independent current, voltage and colour settings while one shared lens changes", async () => {
  await visit(page, "field-indicators-bicolourled--docs")
  const led = preview().locator("[data-bicolour]")
  const levels = () => led.evaluate(node => [node.getAttribute("data-a"), node.getAttribute("data-b")].map(Number))
  const tint = () => led.evaluate(node => getComputedStyle(node).getPropertyValue("--led-color").trim())
  await expect.poll(tint).toBe("#ef4444")
  await field("onB").press("Space")
  await expect.poll(tint).toBe("#f97316")
  await field("onA").press("Space")
  await expect.poll(tint).toBe("#22c55e")
  await field("currentB").fill("1")
  await expect.poll(levels).toEqual([0, Math.sqrt(.051)])
  await field("vfB").fill("3.1")
  await field("vfB").blur()
  await expect.poll(levels).toEqual([0, Math.sqrt(.24 / 2.85)])
  await field("colorB").selectOption("blue")
  await expect.poll(tint).toBe("#3b82f6")
  await field("onB").press("Space")
  await expect.poll(levels).toEqual([0, 0])
  await field("onB").press("Space")
  await expect.poll(tint).toBe("#3b82f6")
  await expect.poll(levels).toEqual([0, Math.sqrt(.24 / 2.85)])
  await field("angle").fill("37")
  await expect.poll(() => led.getAttribute("transform")).toBe("rotate(37)")
  await field("zoom").fill("25")
  await expect.poll(() => led.getAttribute("data-tier")).toBe("full")
  await field("zoom").fill("20")
  await expect.poll(() => led.getAttribute("data-tier")).toBe("simple")
  expect(await preview().locator("[data-feature=label]").count()).toBe(0)
  const halo = led.locator(".led-halo")
  const opacity = () => halo.evaluate(node => Number(getComputedStyle(node).opacity))
  expect(await opacity()).toBeGreaterThan(0)
  expect(await halo.evaluate(node => getComputedStyle(node).pointerEvents)).toBe("none")
  await field("zoom").fill("10")
  await expect.poll(() => led.getAttribute("data-tier")).toBe("silhouette")
  expect(Number(await halo.getAttribute("r"))).toBeGreaterThan(24)
  await field("onB").press("Space")
  await expect.poll(opacity).toBe(0)
  await reset()
  await expect.poll(tint).toBe("#ef4444")
  await expect.poll(() => led.getAttribute("data-tier")).toBe("full")
  await expect.poll(() => field("colorB").count()).toBe(0)
  expect(await field("currentB").count()).toBe(0)
  await field("onB").press("Space")
  await expect.poll(() => field("colorB").inputValue()).toBe("green")
  await expect.poll(() => field("currentB").inputValue()).toBe("5")
  expect(await led.locator("[data-pad]").count()).toBe(4)
})

it("ST board frames and direct brightness keep board-specific states separate from the current model", async () => {
  const base = "field-indicators-bicolourled--"
  for (const [story, names] of [["discovery", ["Off", "At rest", "Communication"]], ["nucleo", ["Off", "USB ready", "Communication", "Error"]]] as const) {
    const root = await visit(page, base + story)
    expect(await root.locator("figcaption").allTextContents()).toEqual(names)
    const colors = await root.locator("[data-bicolour]").evaluateAll(nodes => nodes.map(node =>
      Number(node.getAttribute("data-a")) + Number(node.getAttribute("data-b")) > 0 ? getComputedStyle(node).getPropertyValue("--led-color") : "off"))
    expect(colors).toEqual(["off", "#ef4444", "#22c55e", "#f97316"].slice(0, names.length))
  }
  const current = await visit(page, base + "current")
  expect(await current.locator("[data-channel]").allTextContents()).toEqual(["A red, 22.58%, 1 mA, 4.08 mcd", "B green, 51.96%, 5 mA, 21.60 mcd"])
  const direct = await visit(page, base + "brightness")
  expect(await direct.locator("[data-channel]").allTextContents()).toEqual(["A red, 50%", "B green, 25%"])
})

for (const theme of ["light", "dark"]) it(`Soon feathers only the footprint and preserves WCAG text contrast in ${theme}`, async () => {
  await visit(page, "field-boards-soon--docs", theme)
  const area = preview().locator("[data-soon]")
  const paint = area.locator("[data-blur]")
  await expect.poll(() => paint.count()).toBe(1)
  const shades = []
  for (const color of ["Black", "Dark grey", "Grey", "Light grey"]) {
    await field("color").selectOption(color)
    await expect.poll(() => paint.getAttribute("data-blur")).toBe(color)
    const pixels = await preview().locator("svg").screenshot()
    const sample = await area.evaluate(async (element, png) => {
      const image = await createImageBitmap(await (await fetch("data:image/png;base64," + png)).blob())
      const ctx = document.createElement("canvas").getContext("2d")!
      ctx.drawImage(image, 0, 0)
      const edge = Array.from({ length: 32 }, (_, x) => ctx.getImageData(x, Math.floor(image.height / 4), 1, 1).data[0])
      const caption = element.querySelectorAll("text")[1]
      ctx.fillStyle = getComputedStyle(caption).fill
      ctx.fillRect(0, 0, 1, 1)
      const light = (c: number) => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4
      const text = light(ctx.getImageData(0, 0, 1, 1).data[0] / 255)
      const body = light(edge.at(-1)! / 255)
      const filtered = element.querySelectorAll("[filter] :is(text, [data-clock], [data-badge])")
      return { shade: edge.at(-1)!, steps: new Set(edge).size, filtered: filtered.length,
        contrast: (Math.max(text, body) + .05) / (Math.min(text, body) + .05) }
    }, pixels.toString("base64"))
    expect.soft(sample.filtered).toBe(0)
    expect.soft(sample.contrast, color).toBeGreaterThanOrEqual(4.5)
    if (color === "Grey") expect.soft(sample.steps).toBeGreaterThan(8)
    shades.push(sample.shade)
  }
  expect(new Set(shades).size).toBe(4)
  expect(shades).toEqual(shades.toSorted((a, b) => a - b))
  await reset()
  await expect.poll(() => paint.getAttribute("data-blur")).toBe("Grey")
})

it("Soon draws, moves and resizes a shape under rotation, then deletes it without changing the others", async () => {
  await page.goto("http://storybook.test/iframe.html?viewMode=story&id=field-boards-soon--editor&args=angle:90")
  const editor = page.locator(".soon-editor")
  const plane = editor.locator('svg[aria-label="Drawing area"]')
  const figures = editor.locator("[data-figure]")
  await figures.first().waitFor()
  const original = await figures.evaluateAll(nodes => nodes.map(n => n.outerHTML))
  const count = original.length
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 5 })
    await page.mouse.up()
  }
  await editor.getByRole("button", { name: "Rectangle", exact: true }).click()
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  const box = (await plane.boundingBox())!
  const x = box.x + box.width * .27, y = box.y + box.height * .27
  await drag(x, y, box.width * .3, box.height * .2)
  await expect.poll(() => figures.count()).toBe(count + 1)
  const coordinate = async (key: string) => Number(await editor.getByLabel(key + " (%)").inputValue())
  const x1 = await coordinate("X1"), y1 = await coordinate("Y1")
  expect(await coordinate("X2")).toBeGreaterThan(x1)
  expect(await coordinate("Y2")).toBeLessThan(y1)
  await drag(x + box.width * .15, y + box.height * .1, -10, 10)
  await expect.poll(() => coordinate("X1")).toBeGreaterThan(x1)
  expect(await coordinate("Y1")).toBeGreaterThan(y1)
  const handle = (await editor.locator('[data-handle="last"]').boundingBox())!
  await drag(handle.x + handle.width / 2, handle.y + handle.height / 2, box.width, box.height)
  await expect.poll(() => coordinate("X2")).toBe(100)
  expect(await coordinate("Y2")).toBe(0)
  await editor.getByRole("button", { name: "Remove", exact: true }).click()
  await expect.poll(() => figures.count()).toBe(count)
  expect(await figures.evaluateAll(nodes => nodes.map(n => n.outerHTML))).toEqual(original)
})

it("Soon keeps one inert reservation across renaming, rotation and zoom without obscuring the accessible name", async () => {
  await visit(page, "field-boards-soon--docs")
  const area = preview().locator("[data-soon]")
  await field("label").fill("Microphone")
  await expect.poll(() => area.getAttribute("aria-label")).toContain("Microphone")
  await preview().getByText("Microphone", { exact: true }).waitFor()
  await field("angle").fill("90")
  await expect.poll(() => area.locator("g").first().getAttribute("transform")).toBe("rotate(90)")
  await field("zoom").fill("25")
  await expect.poll(() => area.getAttribute("data-tier")).toBe("simple")
  expect(await area.locator("text").count()).toBe(0)
  expect(await area.getAttribute("aria-label")).toContain("Microphone")
  await field("zoom").fill("10")
  await expect.poll(() => area.getAttribute("data-tier")).toBe("silhouette")
  expect(await area.locator("[data-clock],a,button,[tabindex],[data-pin]").count()).toBe(0)
  await reset()
  await expect.poll(() => area.getAttribute("aria-label")).toContain("Ethernet")
})

it("Storybook 11 keeps a switch in sync with the rendered light before the controls receive the update", async () => {
  const delayed = await openPage(browser)
  try {
    await delayed.addInitScript(() => {
      type Channel = { emit: (event: string, ...args: unknown[]) => void }
      let current: Channel
      const saved: unknown[][] = []
      Object.defineProperty(window, "__STORYBOOK_ADDONS_CHANNEL__", {
        configurable: true,
        get: () => current,
        set(channel: Channel) {
          current = channel
          const emit = channel.emit.bind(channel)
          channel.emit = (event, ...args) => {
            if (event === "storyArgsUpdated") saved.push(args)
            else emit(event, ...args)
          }
          Object.assign(window, { pendingControls: () => saved.length, releaseControls: () => {
            channel.emit = emit
            for (const args of saved) emit("storyArgsUpdated", ...args)
            return saved.length
          } })
        },
      })
    })
    const root = await visit(delayed, "field-indicators-bicolourled--docs")
    const toggle = root.locator('.field-controls input[name="onB"]')
    const light = root.locator(".ref-preview [data-bicolour]")
    const angle = root.locator('.field-controls input[name="angle"]')
    for (const enabled of [true, false, true, false]) {
      const turn = enabled ? "30" : "-45"
      await toggle.press("Space")
      await expect.poll(async () => Number(await light.getAttribute("data-b")) > 0).toBe(enabled)
      await angle.fill(turn)
      await angle.blur()
      await expect.poll(() => light.getAttribute("transform")).toBe(`rotate(${turn})`)
      expect(Number(await light.getAttribute("data-b"))).toBeCloseTo(enabled ? Math.sqrt(.27) : 0, 14)
      expect(await toggle.isChecked()).toBe(enabled)
    }
    await expect.poll(() => delayed.evaluate(() => Reflect.get(window, "pendingControls")())).toBeGreaterThan(0)
    await delayed.evaluate(() => Reflect.get(window, "releaseControls")())
    expect(await toggle.isChecked()).toBe(false)
    expect(await light.getAttribute("data-b")).toBe("0")
  } finally {
    await delayed.close()
  }
})

it("EthernetConnector preserves the plug during edits and resets the housing and cable together", async () => {
  await visit(page, "field-connectors-ethernetconnector--docs")
  const jack = preview().locator("[data-ethernet]")
  await jack.tap()
  await expect.poll(() => jack.getAttribute("aria-pressed")).toBe("true")
  await field("connector").selectOption("RJ11 — 6P2C")
  await expect.poll(() => jack.locator("[data-contact]").count()).toBe(2)
  expect(await jack.locator("[data-empty-slot]").count()).toBe(4)
  await field("connector").selectOption("RJ45 — Plastic")
  await choose(page.getByRole("radio", { name: "top" }))
  await field("zoom").fill("25")
  await expect.poll(() => jack.getAttribute("data-tier")).toBe("simple")
  expect(await jack.getAttribute("data-ethernet")).toBe("Plastic")
  expect(await jack.locator("[data-light]").count()).toBe(0)
  expect(await jack.getAttribute("aria-pressed")).toBe("true")
  await reset()
  await expect.poll(() => jack.getAttribute("aria-pressed")).toBe("false")
  expect(await jack.getAttribute("data-ethernet")).toBe("Shielded")
  await jack.press("Space")
  await expect.poll(() => jack.getAttribute("aria-pressed")).toBe("true")
  await reset()
  await expect.poll(() => jack.getAttribute("aria-pressed")).toBe("false")
})

it("EthernetConnector pauses, completes a packet exchange and loses link from either end", async () => {
  const story = await visit(page, "field-connectors-ethernetconnector--packet-exchange")
  const action = (name: string) => story.getByRole("button", { name, exact: true })
  await action("UDP").click()
  await action("Play").click()
  await action("Pause").click()
  const packet = story.locator("[data-frame]")
  expect(await packet.evaluate(el => getComputedStyle(el).animationPlayState)).toBe("paused")
  await action("Resume").click()
  await expect.poll(() => story.getByRole("status").innerText(), { timeout: 12000 }).toBe("Complete")
  await action("Replay").click()
  for (const name of ["Computer cable", "Arduino Uno + Shield 2 cable"]) {
    await action(name).press("Enter")
    expect(await action("Play").isDisabled()).toBe(true)
    expect(await packet.count()).toBe(0)
    expect(await story.locator('[data-light][data-on="true"]').count()).toBe(0)
    await action(name).press("Enter")
    await action("Step").click()
    expect(await packet.innerText()).toContain("ARP")
  }
})
