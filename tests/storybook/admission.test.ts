import { expect, it } from "vitest"
import { CATALOGUE } from "../../src/schematic/catalogue.gen"
import { partPolicies, sharedParts } from "../../src/schematic/part-library"
import { checkAssemblies, checkParts, moduleModels } from "./assemblies"
import { entries } from "./library"

const names = Object.values(sharedParts).flat()

const candidates = ["DisplayPanel", "AddressableLed", "UltrasonicTransducer", "FfcTail", "InstrumentCase", "Membrane", "MembraneKey", "PushEncoder", "SealedProbe", "Trimmer"] as const

it("the owner approved every library part except the temporary P15 ribbon and the candidates under review", () => {
  expect(Object.keys(partPolicies).sort()).toEqual(names.toSorted())
  const waiting = names.filter(name => partPolicies[name].status !== "approved")
  expect(waiting.toSorted()).toEqual(["TemporaryRibbon", ...candidates].sort())
  for (const name of candidates) {
    expect(partPolicies[name].status).toBe("candidate")
    expect(() => checkParts([name], entries, true), name).toThrow(/approval/)
  }
  expect(partPolicies.TemporaryRibbon).toMatchObject({ status: "temporary", only: "base:P15" })
  checkParts(names.filter(name => !waiting.includes(name)), entries, true)
})

it("a page alone never admits an unapproved part to an assembly", () => {
  checkParts(["TemporaryRibbon"], entries)
  for (const [kind, model] of [["BoardAssembly", "arduino-uno"], ["ModuleAssembly", "hc-sr04"]]) {
    const title = "Field/Assemblies/" + kind
    const page = ["docs", "playground", "example"].map(key => ({
      title, id: kind.toLowerCase() + "--" + key, type: key === "docs" ? key : "story",
    }))
    const parts = ["PCB", "TemporaryRibbon"]
    const layout = { [page[2].id]: { models: [model], parts } }
    expect(() => checkAssemblies([...entries.filter(e => !e.title.startsWith("Field/Assemblies/")), ...page], layout, new Map([[model, parts]])), kind).toThrow(/approval/)
  }
})

it("board and module inventory: classify every addition and require a reviewed layout outside the legacy inventory", () => {
  const legacyBoards = [
    "open746i-c", "nucleo-f429zi", "stm32f4-discovery", "olimex-stm32-h405", "netduino-plus-2",
    "weact-blackpill-f411", "weact-blackpill-f401ce", "weact-blackpill-f401cc", "arduino-uno", "arduino-nano",
  ]
  const singleParts = [
    "stm32f746ig", "stm32f429zi", "stm32f407vg", "stm32f405rg", "stm32f411ce", "stm32f401ce", "stm32f401cc", "atmega328p",
    "atmega328p-au", "pic16f627", "pic16f627-04", "pic16f628", "pic16f628-04", "pic16lf627", "pic16lf628", "pic16f627a",
    "pic16f628a", "pic16f648a", "pic16lf627a", "pic16lf628a", "pic16lf648a",
    "crystal", "resonator", "oscillator", "eeprom-24c", "hc595", "hct595", "ne555", "opamp-generic", "opamp-lm358",
    "opamp-lm741", "opamp-tl072", "opamp-mcp6002", "opamp-lmv358",
    "buzzer-cem-1203-42", "buzzer-at-1224-twt-5v-2", "buzzer-cmt-0904-83t", "buzzer-tmb12a05", "buzzer-sdc1610m5-01",
    "buzzer-cmi-9650c-030", "buzzer-pkm13epyh4000-a0", "buzzer-pkm17epp-2002-b0", "buzzer-pkb24spch3601-b0", "servo-sg90",
    "ws2812b", "ws2812", "ws2812-6pin", "ws2812s", "ws2812a", "ws2812c", "ws2812d", "ws2812e", "sk6812", "sk6812rgbw", "ws2813",
    "ws2813b", "ws2813b-rgbw", "ws2815", "ws2815b", "ws2815b-4pin", "ws2816", "ws2916", "ws2916a-rgbw", "ws2811", "ws2913",
    "ws2818", "ws2814", "ws2814b", "ws2805", "ws2914", "ws2915", "ws2801", "rgb-led", "seven-segment-ca", "seven-segment-cc",
    "seven-segment-4-ca", "seven-segment-4-cc",
    "tp4056", "dw03", "mt3608", "ncp1117", "lp2985", "battery", "dc-source", "ac-source", "pulse-source", "transformer",
    "polyfuse",
    "voltmeter", "ammeter", "logic-state", "serial-terminal",
    "ds18b20", "encoder-ec11",
    "resistor", "potentiometer", "capacitor", "capacitor-polarized", "inductor", "led", "pushbutton", "switch", "ground",
    "supply",
    "diode", "zener", "npn", "pnp", "nmos", "pmos",
  ]
  const models = CATALOGUE.filter(m => !m.retired)
  expect(models.filter(m => !m.board && !moduleModels.has(m.id)).map(m => m.id).sort(),
    "Classify each part independently. New assemblies need a validated layout and inventory.").toEqual(singleParts.sort())
  expect(models.filter(m => m.board || m.category === "boards").map(m => m.id).sort()).toEqual(legacyBoards.sort())
  expect(models.filter(m => !m.board && moduleModels.has(m.id)).map(m => m.id).sort()).toEqual([...moduleModels].sort())
})
