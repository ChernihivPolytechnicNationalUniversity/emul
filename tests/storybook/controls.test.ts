import { chromium, type Browser, type Page } from "playwright"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { entries, openPage, readStory, visit } from "./library"
import { visible, type ArgType, type Settings } from "./parameters"

type Args = Settings["args"]

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch()
  page = await openPage(browser)
})
afterAll(async () => browser?.close())

const parts = entries.filter(e => e.type === "docs" && /^Field\/(?!Symbols\/|Assemblies\/)/.test(e.title) && !e.importPath.endsWith(".mdx"))

const draw = (storyId: string, args: Args) => page.evaluate(({ storyId, args }) => new Promise<string>(resolve => {
  const channel = (window as never as { __STORYBOOK_ADDONS_CHANNEL__: { once(e: string, f: () => void): void; on(e: string, f: () => void): void; off(e: string, f: () => void): void; emit(e: string, v: object): void } }).__STORYBOOK_ADDONS_CHANNEL__
  const root = document.querySelector("#storybook-root")!
  const read = () => {
    const copy = root.cloneNode(true) as Element
    copy.querySelectorAll("title, desc").forEach(node => node.remove())
    for (const node of copy.querySelectorAll("*")) for (const { name } of [...node.attributes])
      if (/^(?:aria-|data-|id$|role$|tabindex$)/.test(name)) node.removeAttribute(name)
    return copy.innerHTML.replace(/:r\w+:|«\w+»|_r_\w+_/g, "id")
  }
  channel.once("storyRendered", () => {
    let last = "", since = performance.now()
    const again = () => { since = performance.now() }
    channel.on("storyRendered", again)
    const settle = () => {
      const now = read()
      if (now !== last) [last, since] = [now, performance.now()]
      if (performance.now() - since < 90) requestAnimationFrame(settle)
      else {
        channel.off("storyRendered", again)
        resolve(now)
      }
    }
    settle()
  })
  channel.emit("updateStoryArgs", { storyId, updatedArgs: args })
}), { storyId, args })

function reveal(types: Record<string, ArgType>, name: string, args: Args): Args {
  if (visible(types, name, args)) return args
  const rule = types[name].if!
  const { options, control } = types[rule.arg]
  const value = "eq" in rule ? rule.eq : "neq" in rule ? options!.find(o => o !== rule.neq) : control?.type === "text" ? "A1" : rule.truthy ?? true
  return { ...args, [rule.arg]: value }
}

const samples: Record<string, string> = { rowNames: "A, B", depths: "2, 3, 2, 2, 2, 2, 2, 2", sharedPositions: "1" }

function alternatives(name: string, { options, control }: ArgType, value: unknown): unknown[] {
  if (control?.type === "inline-check" || control?.type === "check") return [Array.isArray(value) && value.length ? [] : [options![0]]]
  if (options) return options.filter(o => o !== value)
  if (control?.type === "boolean") return [!value]
  if (control?.type === "number" || control?.type === "range") {
    const step = control.step ?? 1, now = Number(value ?? 0)
    const reach = Math.max(step, Math.abs(now) * .25)
    return [now + reach, now - reach, control.max, control.min].filter((n): n is number =>
      n !== undefined && n >= (control.min ?? -Infinity) && n <= (control.max ?? Infinity) && n !== now)
  }
  if (name in samples) return [samples[name]]
  return control?.type === "text" ? ["Q7", ""].filter(text => text !== value) : []
}

const dependent = new Map<string, Args>([
  ["field-boards-pcb diameter", { shape: "Disc", circular: true }],
  ["field-contacts-jumper contact", { fitted: [] }],
  ["field-contacts-jumper contactPost", { fitted: [], pattern: "Dual selector" }],
  ["field-packages-icpackage printX", { printScale: 50 }],
  ["field-packages-icpackage printY", { printScale: 50 }],
  ["field-contacts-pinheader numbers", { zoom: 200 }],
  ["field-contacts-pinheader rowPitch", { example: "JTAG" }],
  ["field-contacts-pinheader shroud", { example: "JTAG" }],
  ["field-contacts-pinheader rowNamesAt", { example: "I2C", rowNames: "A, B" }],
  ["field-contacts-pinheader sharedPositions", { example: "I2C" }],
  ["field-contacts-pinheader rowNames", { example: "I2C" }],
])

const heldOffsets = new Map([["field-controls-joystick centerRadiusMm", 2.2]])

async function drawHeld(id: string, args: Args, offsetMm: number) {
  await draw(id, args)
  const [x, y] = await page.locator("#storybook-root .joystick").evaluate((stick, offset) => {
    const point = new DOMPoint(offset, 0).matrixTransform((stick as SVGGElement).getScreenCTM()!)
    return [point.x, point.y]
  }, offsetMm)
  await page.mouse.move(x, y)
  await page.mouse.down()
  const drawing = await draw(id, args)
  await page.mouse.up()
  return drawing
}

describe.each(parts.map(e => [e.title.split("/").at(-1)!, e.id.replace(/--docs$/, "--playground")]))("%s", (_, id) => {
  it("every control redraws the part and no two options draw the same", async () => {
    await visit(page, id)
    const { types, args } = await readStory(page)
    const names = Object.keys(types).filter(name => types[name].control?.type && !types[name].table?.disable && types[name].control.type !== "file")
    expect(names.length).toBeGreaterThan(0)
    const open: Args = { ...args }
    for (const name of names) if (/^show[A-Z]/.test(name)) open[name] = true
    for (const text of ["caption", "first", "label", "name"]) if (names.includes(text) && !open[text]) open[text] = "A1"
    const chained = names.filter(name => types[name].if && types[types[name].if.arg]?.if)
    expect(chained, "conditions on a control that can be hidden").toEqual([])
    const dead: string[] = []
    for (const name of names) {
      const base = { ...reveal(types, name, open), ...dependent.get(id.replace("--playground", "") + " " + name) }
      const offset = heldOffsets.get(id.replace("--playground", "") + " " + name)
      const show = (args: Args) => offset ? drawHeld(id, args, offset) : draw(id, args)
      const before = await show(base)
      const seen = new Map([[before, String(base[name])]])
      const choices = alternatives(name, types[name], base[name])
      let changed = false
      for (const value of choices) {
        const after = await show({ ...base, [name]: value })
        changed ||= after !== before
        if (types[name].options && value !== "Custom" && value !== "Auto" && value !== "auto" && base[name] !== "Auto" && base[name] !== "auto" && seen.has(after))
          dead.push(`${name}: ${String(value)} looks like ${seen.get(after)}`)
        seen.set(after, String(value))
      }
      if (!changed) dead.push(name + " changes nothing")
    }
    expect(dead).toEqual([])
  }, 120_000)
})
