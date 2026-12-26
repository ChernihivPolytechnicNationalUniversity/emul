import { assemblyNames, partPolicy, sharedParts } from "../../src/schematic/part-library"
import { CATALOGUE } from "../../src/schematic/catalogue.gen"

export const moduleModels = new Set([
  "hc-sr04", "hc-sr04-slow", "hc-sr04p", "rcwl-1601", "parallax-ping", "us-100", "jsn-sr04t",
  "usb-uart-ch340g", "usb-uart-cp2102", "usb-uart-ft232rl", "usb-i2c-spi-ch341a", "logic-analyser-8ch",
  "lx-lcbst", "ky-040", "keypad-4x4", "lcd-1602", "lcd-1602-i2c", "oled-ssd1306-i2c", "oled-ssd1306-i2c-32",
  "oled-ssd1306-spi", "lcd7-f", "led-stick-8", "led-matrix-8x8", "led-ring-12", "led-ring-16", "led-ring-24",
  "fc22-mq-2", "fc22-mq-3", "fc22-mq-9", "fc22-mq135",
  "waveshare-mq-2", "waveshare-mq-3", "waveshare-mq-5", "waveshare-mq-7", "waveshare-mq135",
  "gravity-mq-2", "gravity-mq-3b", "gravity-mq-4", "gravity-mq-5", "gravity-mq-6", "gravity-mq-7b", "gravity-mq-8", "gravity-mq-9b",
  "grove-mq-2", "grove-mq-3", "grove-mq-5", "grove-mq-9b", "ks0040",
])

const boards = new Set(CATALOGUE.filter(model => !model.retired && model.board).map(model => model.id))
const groups = new Map<string, string>(Object.entries(sharedParts).flatMap(([group, names]) =>
  names.map(name => [name, group] as const)))

type Entry = { id: string; title: string; type: string }
export type Layout = { models: readonly string[]; parts: readonly string[] }

export function checkParts(parts: readonly string[], entries: readonly Entry[], forAssembly = false) {
  const required = new Set(parts)
  for (const name of required) {
    const group = groups.get(name)
    if (!group) throw Error(`Unknown shared part: ${name}`)
    const policy = partPolicy(name)
    if (!policy) throw Error(`Missing part policy: ${name}`)
    for (const child of policy.requires ?? []) required.add(child)
    if (forAssembly && policy.status !== "approved") throw Error(`Missing design approval: ${name}`)
    const title = `Field/${group}/${name}`
    const pages = entries.filter(e => e.type === "docs" && e.title.startsWith("Field/") && e.title.split("/").at(-1) === name)
    const stories = entries.filter(e => e.type === "story" && e.title === title)
    if (pages.length !== 1 || pages[0].title !== title || stories.length < 2 || !stories[0].id.endsWith("--playground")) {
      throw Error(`Missing or duplicate part page: ${title}`)
    }
  }
}

type Inventory = ReadonlyMap<string, readonly string[]>

function checkInventory({ models, parts }: Layout, reviewedParts: Inventory) {
  const actual = parts.toSorted()
  for (const model of models) {
    const expected = reviewedParts.get(model)?.toSorted()
    if (!expected || expected.length !== actual.length || expected.some((part, i) => part !== actual[i])) {
      throw Error(`Assembly inventory mismatch for ${model}`)
    }
  }
}

export function checkAssemblies(entries: readonly Entry[], layouts: Record<string, Layout>, reviewedParts: Inventory) {
  const pending = new Set(Object.keys(layouts))
  const covered = new Set<string>()
  for (const { title } of entries) {
    const name = title.split("/").at(-1)
    const assembly = assemblyNames.find(candidate => candidate === name)
    if (assembly ? title !== "Field/Assemblies/" + assembly : title.startsWith("Field/Assemblies/")) {
      throw Error(`Invalid assembly path: ${title}`)
    }
  }
  for (const name of assemblyNames) {
    const page = entries.filter(e => e.title === "Field/Assemblies/" + name)
    if (!page.length) continue
    const [docs, playground, ...examples] = page
    if (docs.type !== "docs" || playground?.type !== "story" || !playground.id.endsWith("--playground") ||
        !examples.length || examples.some(e => e.type !== "story" || e.id.endsWith("--playground"))) {
      throw Error(`Expected Docs, Playground and a layout example for ${name}`)
    }
    for (const { id } of examples) {
      const layout = layouts[id]
      if (!pending.delete(id) || !layout || !Array.isArray(layout.models) || !Array.isArray(layout.parts) ||
          Reflect.ownKeys(layout).some(key => key !== "models" && key !== "parts")) {
        throw Error(`Expected one reviewed layout for ${id}`)
      }
      const { models, parts } = layout
      const allowed = name === "BoardAssembly" ? boards : moduleModels
      if (!models.length) throw Error(`Missing model for ${id}`)
      for (const model of models) {
        if (!allowed.has(model) || covered.has(model)) throw Error(`Unexpected or duplicate model: ${model}`)
        covered.add(model)
      }
      if (models.length === 1 && models[0] === "open746i-c" && name === "BoardAssembly") {
        if (parts.filter(p => p === "TemporaryRibbon").length !== 1) throw Error("Expected one Open746I-C P15")
        checkParts(["TemporaryRibbon"],entries)
        checkParts([...parts.filter(p => p !== "TemporaryRibbon"),"Pin"],entries,true)
      } else checkParts(parts, entries, true)
      if (parts.length < 2) throw Error(`Missing assembly parts for ${id}`)
      checkInventory(layout, reviewedParts)
      if (name === "BoardAssembly" && !parts.includes("PCB")) throw Error(`Missing PCB for ${id}`)
    }
  }
  if (pending.size) throw Error(`Unpublished layouts: ${[...pending].join(", ")}`)
  for (const model of reviewedParts.keys()) if (!covered.has(model)) throw Error(`Unpublished model: ${model}`)
}
