import { chromium, type Browser, type Page } from "playwright"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { entries, openPage, readStory, visit } from "./library"
import { settled, trackRenders } from "./settled"
import { visible, type ArgType, type Settings } from "./parameters"

type Args = Settings["args"]

let browser: Browser
beforeAll(async () => { browser = await chromium.launch() })
afterAll(async () => browser?.close())

async function onOwnPage(check: (page: Page) => Promise<void>) {
  const page = await openPage(browser)
  await trackRenders(page)
  try { await check(page) } finally { await page.close() }
}

const parts = entries.filter(e => e.type === "docs" && /^Field\/(?!Symbols\/|Assemblies\/)/.test(e.title) && !e.importPath.endsWith(".mdx"))

const draw = (page: Page, storyId: string, args: Args, quietMs = 90) => page.evaluate(({ storyId, args, quietMs }) => new Promise<string>(resolve => {
  const channel = (window as never as { __STORYBOOK_ADDONS_CHANNEL__: { emit(e: string, v: object): void } }).__STORYBOOK_ADDONS_CHANNEL__
  const root = document.querySelector("#storybook-root")!
  const read = () => {
    if (!root.querySelector("svg")) return ""
    const copy = root.cloneNode(true) as Element
    copy.querySelectorAll("title, desc").forEach(node => node.remove())
    for (const node of copy.querySelectorAll("*")) for (const { name } of [...node.attributes])
      if (/^(?:aria-|data-|id$|role$|tabindex$)/.test(name)) node.removeAttribute(name)
    return copy.innerHTML.replace(/:r\w+:|«\w+»|_r_\w+_/g, "id")
  }
  channel.emit("updateStoryArgs", { storyId, updatedArgs: args })
  let last = "", since = performance.now()
  const settle = () => {
    const now = read()
    if (now !== last || !window.rendersSettled()) [last, since] = [now, performance.now()]
    if (performance.now() - since < quietMs) requestAnimationFrame(settle)
    else resolve(now)
  }
  settle()
}), { storyId, args, quietMs })

const liveArgs = (target: Page) => target.evaluate(() => {
  const { currentRender, storyStoreValue } = (window as never as { __STORYBOOK_PREVIEW__: { currentRender: { id: string }; storyStoreValue: { args: { get(id: string): Record<string, unknown> } } } }).__STORYBOOK_PREVIEW__
  return JSON.parse(JSON.stringify(storyStoreValue.args.get(currentRender.id))) as Record<string, unknown>
})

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
  ["field-contacts-pinheader captionOffset", { placement: "Side", beside: true }],
  ["field-contacts-pinheader rowPitch", { example: "JTAG" }],
  ["field-contacts-pinheader shroud", { example: "JTAG" }],
  ["field-contacts-pinheader rowNamesAt", { example: "I2C", rowNames: "A, B" }],
  ["field-contacts-pinheader sharedPositions", { example: "I2C" }],
  ["field-contacts-pinheader rowNames", { example: "I2C" }],
])

const wired = { state: "2 wires", wired: true }
dependent.set("field-contacts-pin color", wired)

const samePicture = new Map([
  ["field-contacts-pin kind", "Digital and Node"],
  ["field-contacts-jumper contact", "Digital and Node"],
])

const sameByDesign = (key: string, a: unknown, b: unknown) =>
  samePicture.get(key)?.toLowerCase() === [a, b].map(String).sort((x, y) => x.localeCompare(y)).join(" and ").toLowerCase()

type Quiet = { when?: RegExp; because: string }
const quiet = new Map<string, Quiet>([
  ["field-controls-joystick centerRadiusMm", { because: "sets the press area, checked by holding the stick" }],
  ["field-packages-icpackage printY", { because: "the starting text fills the case, a smaller print scale leaves room to move" }],
  ["field-contacts-jumper contact", { because: "a cap covers the chosen post, a click takes it off" }],
  ["field-contacts-jumper contactPost", { because: "a cap covers the chosen post, a click takes it off" }],
  ["field-contacts-zeroohmlink showZero", { when: /^initial=/, because: "a click fits the chip" }],
  ["field-contacts-zeroohmlink printScale", { when: /^initial=/, because: "a click fits the chip" }],
  ["field-contacts-zeroohmlink printAngle", { when: /^initial=/, because: "a click fits the chip" }],
])

const heldOffsets = new Map([["field-controls-joystick centerRadiusMm", 2.2]])

async function drawHeld(page: Page, id: string, args: Args, offsetMm: number) {
  await draw(page, id, args)
  const [x, y] = await page.locator("#storybook-root .joystick").evaluate((stick, offset) => {
    const point = new DOMPoint(offset, 0).matrixTransform((stick as SVGGElement).getScreenCTM()!)
    return [point.x, point.y]
  }, offsetMm)
  await page.mouse.move(x, y)
  await page.mouse.down()
  const drawing = await draw(page, id, args)
  await page.mouse.up()
  return drawing
}

describe.concurrent.each(parts.map(e => [e.title.split("/").at(-1)!, e.id.replace(/--docs$/, "--playground")]))("%s", (_, id) => {
  it("every control redraws the part and no two options draw the same", () => onOwnPage(async (page) => {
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
      const key = id.replace("--playground", "") + " " + name
      const base = { ...reveal(types, name, open), ...dependent.get(key) }
      const offset = heldOffsets.get(key)
      const show = (args: Args) => offset ? drawHeld(page, id, args, offset) : draw(page, id, args)
      const before = await show(base)
      const seen = new Map([[before, String(base[name])]])
      const choices = alternatives(name, types[name], base[name])
      let changed = false
      for (const value of choices) {
        const after = await show({ ...base, [name]: value })
        if (!after) dead.push(`${name}: ${String(value)} draws nothing`)
        changed ||= after !== before
        const twin = seen.get(after)
        const drawnAgain = twin !== undefined && types[name].options && String(value) !== twin &&
          await draw(page, id, { ...base, [name]: value }, 600) !== await draw(page, id, { ...base, [name]: types[name].options.find(option => String(option) === twin) }, 600)
        if (types[name].options && !drawnAgain && value !== "Custom" && value !== "Auto" && value !== "auto" && base[name] !== "Auto" && base[name] !== "auto" && seen.has(after) && !sameByDesign(key, value, seen.get(after)))
          dead.push(`${name}: ${String(value)} looks like ${seen.get(after)}`)
        seen.set(after, String(value))
      }
      if (!changed) dead.push(name + " changes nothing")
    }
    expect(dead).toEqual([])
  }), 240_000)
})

const isChoice = ({ options, control }: ArgType) => !!options || control?.type === "boolean"

describe.concurrent.each(parts.map(e => [e.title.split("/").at(-1)!, e.id.replace(/--docs$/, "--playground")]))("%s", (_, id) => {
  it("shows no control that has nothing to change", () => onOwnPage(async (page) => {
    await visit(page, id)
    const { types, args } = await readStory(page)
    const names = Object.keys(types).filter(name => types[name].control?.type && !types[name].table?.disable && types[name].control.type !== "file")
    if (args.first === "") args.first = "A1"
    const states: [string, Args][] = [["at start", args]]
    for (const name of names) if (isChoice(types[name]) && !["tier", "package"].includes(name) && visible(types, name, args))
      for (const value of alternatives(name, types[name], args[name])) states.push([`${name}=${String(value)}`, { ...args, [name]: value }])
    const dead: string[] = []
    for (const [state, base] of states) {
      const before = await draw(page, id, base)
      if (!before) dead.push(state + " draws nothing")
      const settled = { ...base, ...await liveArgs(page) }
      for (const name of names) {
        if (["tier", "zoom"].includes(name) || state.startsWith(name + "=") || !visible(types, name, settled)) continue
        const reason = quiet.get(id.replace("--playground", "") + " " + name)
        if (reason && (!reason.when || reason.when.test(state))) continue
        let changed = false
        for (const value of alternatives(name, types[name], settled[name])) {
          const after = { ...settled, [name]: value }
          changed = await draw(page, id, after) !== before || await draw(page, id, after, 400) !== await draw(page, id, settled, 400)
          if (changed) break
        }
        if (!changed) dead.push(`${name} changes nothing with ${state}`)
      }
    }
    expect(dead).toEqual([])
  }), 600_000)
})

const dormant = new Map([
  ["field-contacts-pinheader--branched-names bracketStart", "belongs to the pin bank and waits for a group name"],
  ["field-contacts-pinheader--branched-names bracketEnd", "belongs to the pin bank and waits for a group name"],
])

const written = (args: Args, key: string) => JSON.stringify(args[key])

describe.concurrent.each(parts.map(e => [e.title.split("/").at(-1)!, e.title]))("%s", (_, title) => {
  it("every story starts from settings that its own conditions keep and its preview leaves alone", () => onOwnPage(async (page) => {
    const stories = entries.filter(e => e.type === "story" && e.title === title)
    expect(stories.length).toBeGreaterThan(0)
    await visit(page, stories.find(e => e.id.endsWith("--playground"))!.id)
    const { args: usual } = await readStory(page)
    const faults: string[] = []
    for (const { id, name } of stories) {
      await visit(page, id)
      await settled(page)
      const { types, args } = await readStory(page)
      const live = await liveArgs(page)
      for (const key of Object.keys({ ...args, ...live })) if (written(live, key) !== written(args, key))
        faults.push(`${name}: ${key} starts as ${written(args, key)} and becomes ${written(live, key)}`)
      const hidden = (key: string) => types[key] && written(args, key) !== written(usual, key) && !visible(types, key, args)
      for (const key of Object.keys(args)) if (hidden(key) && !dormant.has(`${id} ${key}`))
        faults.push(`${name}: ${key} is set to ${written(args, key)} but its condition drops it`)
    }
    expect(faults).toEqual([])
  }), 240_000)
})
