import { readFileSync } from "node:fs"
import { layouts as boards } from "../../src/schematic/boards/layouts"
import { moduleLayouts } from "../../src/schematic/boards/module-layouts"
import { expect, it } from "vitest"
import { assemblyNames, fieldGroups, sharedParts } from "../../src/schematic/part-library"
import { CATALOGUE } from "../../src/schematic/catalogue.gen"
import { checkAssemblies, checkParts, moduleModels, type Layout } from "./assemblies"
import { entries } from "./library"

const docs = entries.filter(e => e.type === "docs" && e.title.startsWith("Field/"))
const layouts: Record<string, Layout> = {}
const reviewedParts = new Map<string, readonly string[]>()
const partsOnly = entries.filter(e => !e.title.startsWith("Field/Assemblies/"))
const slugs = {
  "nodemcu-devkit": "nodemcu-devkit", "nodemcu-v3": "nodemcu-v-3", "d1-mini": "d-1-mini", "d1-r1": "d-1-r-1", "d1-r2": "d-1-r-2",
  "arduino-uno": "arduino-uno", "arduino-nano": "arduino-nano", "weact-blackpill": "weact-blackpill",
  "stm32f4-discovery": "stm-32-f-4-discovery", "nucleo-f429zi": "nucleo-f-429-zi", "nucleo-l476rg": "nucleo-l-476-rg",
  "olimex-stm32-h405": "olimex-stm-32-h-405", "netduino-plus-2": "netduino-plus-2", "open746i-c": "open-746-i-c",
}
for (const key of Object.keys(boards) as (keyof typeof boards)[]) {
  const { models, parts } = boards[key]
  const inventory: Record<string,string> = JSON.parse(readFileSync(new URL("../sim/boards/" + key + ".json",import.meta.url),"utf8"))
  const id = "field-assemblies-boardassembly--" + slugs[key]
  layouts[id] = { models, parts: ["PCB",...parts.map(p => p.kind)] }
  for (const model of models) reviewedParts.set(model,["PCB",...Object.values(inventory)])
  it("matches every top-side designator and library component on " + key, () => {
    expect(Object.fromEntries(parts.map(p => [p.ref,p.kind]))).toEqual(inventory)
  })
}

const moduleSlugs: Record<keyof typeof moduleLayouts,string> = {
  "fc22": "fc-22", "fc22-mq-3": "fc-22-mq-3", "fc22-mq-9": "fc-22-mq-9", "grove-gas": "grove-gas", "grove-gas-red": "grove-gas-red", "ks0040": "ks-0040",
  "gravity-gas": "gravity-gas", "gravity-gas-red": "gravity-gas-red", "gravity-gas-mq-9b": "gravity-gas-mq-9-b",
  "waveshare-gas": "waveshare-gas", "waveshare-gas-mq-3": "waveshare-gas-mq-3",
  "hc-sr04": "hcsr-04", "hc-sr04p": "hcsr-04-p", "parallax-ping": "ping", "rcwl-1601": "rcwl-1601", "us-100": "us-100",
  "usb-i2c-spi-ch341a": "ch-341-a", "lcd7-f": "lcd-7-f", "lx-lcbst": "lxlcbst", "ky-040": "ky-040",
  "led-stick-8": "led-stick-8", "led-ring-12": "led-ring-12", "led-ring-16": "led-ring-16", "led-ring-24": "led-ring-24", "led-matrix-8x8": "led-matrix-8-x-8",
  "lcd-1602": "lcd-1602", "lcd-1602-i2c": "lcd-1602-i-2-c",
  "oled-ssd1306-i2c": "oledi-2-c", "oled-ssd1306-i2c-32": "oledi-2-c-32", "oled-ssd1306-spi": "oledspi",
  "usb-uart-ch340g": "ch-340-g", "usb-uart-cp2102": "cp-2102", "usb-uart-ft232rl": "ft-232-rl",
  "logic-analyser-8ch": "logic-analyser", "keypad-4x4": "keypad-4-x-4", "jsn-sr04t": "jsnsr-04-t",
}
for (const key of Object.keys(moduleLayouts) as (keyof typeof moduleLayouts)[]) {
  const { models, parts } = moduleLayouts[key]
  const inventory: Record<string,string> = JSON.parse(readFileSync(new URL("../sim/modules/" + key + ".json",import.meta.url),"utf8"))
  layouts["field-assemblies-moduleassembly--" + moduleSlugs[key]] = { models, parts: ["PCB",...parts.map(p => p.kind)] }
  for (const model of models) reviewedParts.set(model,["PCB",...Object.values(inventory)])
}

it("publishes each Field component once in its functional group and keeps assemblies separate", () => {
  expect(assemblyNames).toEqual(["ModuleAssembly", "BoardAssembly"])
  const names = Object.values(fieldGroups).flat()
  expect(new Set(names).size).toBe(names.length)
  expect(docs.map(d => d.title)).toEqual(Object.entries(fieldGroups).flatMap(([group, components]) =>
    components.map(name => `Field/${group}/${name}`)))
  for (const part of Object.values(sharedParts).flat()) checkParts([part], entries)
  checkAssemblies(entries, layouts, reviewedParts)
})

it("keeps the reviewed composite peripherals distinct from boards, retired models and individual parts", () => {
  const active = CATALOGUE.filter(model => !model.retired && !model.board && moduleModels.has(model.id))
  expect(active.map(model => model.id).sort()).toEqual([...moduleModels].sort())
})

it.each(["PinHeader", "Jumper", "TemporaryRibbon"])("requires the shared Pin inside %s, with Docs, Playground and examples", part => {
  checkParts([part], entries)
  const pin = "Field/Contacts/Pin"
  for (const missing of ["docs", "playground", "examples"]) {
    const rest = entries.filter(e => e.title !== pin || (missing === "docs" ? e.type !== "docs" :
      missing === "playground" ? e.name !== "Playground" : e.type === "docs" || e.name === "Playground"))
    expect(() => checkParts([part], rest), missing).toThrow(/Pin/)
  }
  const copy = { id: "field-modules-pin--docs", type: "docs", title: "Field/Modules/Pin" }
  expect(() => checkParts(["Pin"], [...entries, copy])).toThrow(/Pin/)
})

it("rejects unknown parts, standalone symbols, UI controls, nested assemblies and drawing overrides", () => {
  for (const part of ["CustomPackage", "IcSymbol", "Button", "BoardAssembly", "ModuleAssembly", "path", "toString", "<svg/>"]) {
    expect(() => checkParts(["PCB", part], entries), part).toThrow(/part/)
  }
})

for (const [name, model, wrong] of [
  ["ModuleAssembly", "usb-i2c-spi-ch341a", "arduino-uno"],
  ["BoardAssembly", "arduino-uno", "usb-i2c-spi-ch341a"],
]) {
  const title = "Field/Assemblies/" + name
  const id = "field-assemblies-" + name.toLowerCase() + "--"
  const page = ["docs", "playground", "example"].map(slug => ({
    id: id + slug, title, type: slug === "docs" ? "docs" : "story",
  }))
  const example = id + "example"
  const layout = { models: [model], parts: ["PCB", "PinHeader", "SmdLed", "SmdLed"] }
  const published = [...partsOnly, ...page]
  const evidence = { [example]: layout }
  const fixture = new Map([[model, ["PinHeader", "SmdLed", "PCB", "SmdLed"]]])

  it(`cannot publish ${name} from a list of known parts without an independent inventory`, () => {
    expect(() => checkAssemblies(published, evidence, new Map())).toThrow(/inventory/)
    for (const parts of [["PCB", "PinHeader"], [...layout.parts, "UsbConnector"], layout.parts.slice(1), layout.parts.slice(0, -1)]) {
      expect(() => checkAssemblies(published, { [example]: { ...layout, parts } }, fixture)).toThrow(/inventory/)
    }
  })

  it(`checks every model that shares a ${name} layout`, () => {
    const models = name === "ModuleAssembly" ? ["hc-sr04", "hc-sr04-slow"] : ["weact-blackpill-f411", "weact-blackpill-f401ce"]
    const shared = { [example]: { ...layout, models } }
    const inventory = new Map(models.map(id => [id, layout.parts]))
    checkAssemblies(published, shared, inventory)
    inventory.set(models[1], [...layout.parts, "Pin"])
    expect(() => checkAssemblies(published, shared, inventory)).toThrow(/inventory/)
    expect(() => checkAssemblies(published, evidence, new Map([...fixture, ...inventory]))).toThrow(/Unpublished model/)
  })

  it(`requires a reviewed layout for every ${name} example and rejects empty or misplaced pages`, () => {
    checkAssemblies(published, evidence, fixture)
    expect(() => checkAssemblies(published, {}, fixture)).toThrow(/layout/)
    expect(() => checkAssemblies(partsOnly, evidence, fixture)).toThrow(/layout/)
    expect(() => checkAssemblies([...partsOnly, ...page.slice(0, 2)], {}, fixture)).toThrow(/example/)
    expect(() => checkAssemblies([...partsOnly, ...page.map(e => ({ ...e, title: "Field/Boards/" + name }))], evidence, fixture)).toThrow(/path/)
    expect(() => checkAssemblies([...partsOnly, { ...page[0], title: "Field/Assemblies/PinHeader" }], {}, fixture)).toThrow(/path/)
  })

  it(`blocks ${name} with mismatched models, duplicate coverage or unready dependencies`, () => {
    for (const models of [[], [wrong], ["resistor"], ["unknown"], [model, model]]) {
      expect(() => checkAssemblies(published, { [example]: { ...layout, models } }, fixture)).toThrow(/model/)
    }
    for (const parts of [[], ["PCB"], ["PinHeader"], ["PCB", "Unregistered"]]) {
      expect(() => checkAssemblies(published, { [example]: { ...layout, parts } }, fixture)).toThrow(/part/)
    }
    const duplicate = { ...page[2], id: id + "other" }
    expect(() => checkAssemblies([...published, duplicate], { ...evidence, [duplicate.id]: layout }, fixture)).toThrow(/model/)
    const custom = { ...layout, render: () => null }
    expect(() => checkAssemblies(published, { [example]: custom }, fixture)).toThrow(/layout/)
  })
}
