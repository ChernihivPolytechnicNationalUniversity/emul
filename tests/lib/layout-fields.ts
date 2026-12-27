import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { BoardFace } from "@/components/field/board/BoardFace"
import { addressableLeds } from "@/schematic/addressable-led"
import type { BoardLayout, Placement, Reservation } from "@/schematic/boards/layout"
import type { BoardPrint } from "@/schematic/boards/printing"
import { sourceFor } from "@/schematic/boards/model"
import { displayPanels } from "@/schematic/display-panel"
import { sheets } from "@/schematic/membrane"
import { crystalForms } from "@/schematic/mounted-part"
import { gasSensorPlastics, gasSensorSizes } from "@/schematic/gas-sensor"
import { headerPlacements } from "@/schematic/pin-header"
import { buttonColors, buttonPackages } from "@/schematic/push-button"
import { encoderDetents, encoderShafts } from "@/schematic/push-encoder"
import { slideCases } from "@/schematic/slide-switch"
import { antennaTraces } from "@/schematic/printed-antenna"
import { trimmerPackages } from "@/schematic/trimmer"
import { transducerSizes } from "@/schematic/ultrasonic-transducer"

type Stored = Record<string, unknown>
export type Item = { board: string; list: "parts" | "print" | "soon"; kind: string; ref: string; stored: Stored }
export type Draw = (item: Item, stored: Stored) => string

const fixed = new Set(["kind", "ref", "x", "y"])
const nested = new Set(["label", "print"])

export function itemsOf(layouts: Readonly<Record<string, BoardLayout>>): Item[] {
  return Object.entries(layouts).flatMap(([board, { parts, print, soon, daughter }]) => {
    const list = (name: Item["list"], entries: readonly (Placement | BoardPrint | Reservation)[]) => entries.map((entry, i): Item =>
      ({ board, list: name, kind: "kind" in entry ? entry.kind : "Soon", ref: "ref" in entry ? entry.ref : `${name} ${i + 1}`, stored: entry as unknown as Stored }))
    return [...list("parts", parts), ...list("print", [...print, ...daughter?.print ?? []]), ...list("soon", soon)]
  })
}

export const drawOn = (layouts: Readonly<Record<string, BoardLayout>>, px: number): Draw => ({ board, list, kind }, stored) => {
  const { daughter, ...layout } = layouts[board]
  void daughter
  const alone = { ...layout, parts: [], print: [], soon: [], modelPrint: undefined, [list]: [stored] } as unknown as BoardLayout
  return renderToStaticMarkup(createElement(BoardFace, { layout: alone, source: sourceFor(layout.models[0]), rotation: 0, px, focus: false, states: kind === "ZeroOhmLink" ? { [String(stored.bind)]: { on: true } } : {} }))
}

const isObject = (value: unknown): value is Stored => !!value && typeof value === "object" && !Array.isArray(value)

function pathsOf(stored: Stored): string[][] {
  return Object.entries(stored).filter(([field]) => !fixed.has(field)).flatMap(([field, value]) =>
    nested.has(field) && isObject(value) ? Object.keys(value).map(key => [field, key]) : [[field]])
}

const read = (stored: Stored, [field, key]: string[]) => key ? (stored[field] as Stored)[key] : stored[field]

function write(stored: Stored, [field, key]: string[], value: unknown): Stored {
  if (!key) return { ...stored, [field]: value }
  return { ...stored, [field]: { ...stored[field] as Stored, [key]: value } }
}

const nameOf = (kind: string, path: string[]) => [kind, ...path].join(".")

const known: Readonly<Record<string, readonly unknown[]>> = {
  "label.side": ["top", "right", "bottom", "left"], "label.text": ["Q7"], "print.first": ["Q7"], "print.second": ["Q7"], "print.logo": [undefined], "PrintedAntenna.trace": Object.keys(antennaTraces), label: [{ text: "Q7" }], print: [{ first: "Q7" }],
  "label.angle": [0, 90, 270], angle: [30, 45, 90], mirror: [true, false], color: ["Ink", "Silver", "red", "blue"], core: ["Round"], form: crystalForms,
  "ResistorArray.pins": [4, 8], "Transistor.pins": [3, 6], "IcPackage.pins": [8, 16], "IcPackage.layout": ["Two sides", "Leadless"],
  "ZeroOhmLink.print": [{ scale: 60 }], "ZeroOhmSelector.print": [{ scale: 60 }], "SolderBridge.pads": [2, 3],
  "PinHeader.side": ["Left", "Right"], "Pin.labelSide": ["Left", "Right"], "PinHeader.placement": headerPlacements,
  "PinHeader.nameSize": [1, 1.5], "PinHeader.parallelNames": [true, undefined], "PinHeader.caption": ["Q7"], "PinHeader.showName": [true, false], "PinHeader.table": [true, undefined],
  "PushButton.package": Object.keys(buttonPackages), "PushButton.capColor": Object.keys(buttonColors), "SlideSwitch.package": Object.keys(slideCases),
  "UltrasonicTransducer.package": Object.keys(transducerSizes), "GasSensor.package": Object.keys(gasSensorSizes), "GasSensor.plastic": Object.keys(gasSensorPlastics), "Trimmer.package": Object.keys(trimmerPackages), "Membrane.package": Object.keys(sheets),
  "AddressableLed.package": Object.keys(addressableLeds), "DisplayPanel.package": Object.keys(displayPanels),
  "PushEncoder.shaft": encoderShafts, "PushEncoder.detents": encoderDetents, "SealedProbe.socket": [true, undefined],
  "InstrumentCase.channels": [[["1", "2"], ["3", "4"]]], "BoardText.inverse": [true, false], "BoardText.anchor": ["start", "middle", "end"],
  "BoardBracket.flip": [true, false],
  "Soon.label": ["Q7"],
}
const choicesOf = (kind: string, path: string[]) => known[nameOf(kind, path)] ?? known[path.join(".")] ?? []

function changes(draw: Draw, item: Item, path: string[], values: readonly unknown[]) {
  const now = draw(item, item.stored)
  return values.some(value => {
    try {
      return draw(item, write(item.stored, path, value)) !== now
    } catch {
      return false
    }
  })
}

const resized = (value: unknown) => typeof value === "number" ? [value * 1.25 + .5, value * .8] : typeof value === "boolean" ? [!value] : []

export function deadFields(items: readonly Item[], draw: Draw, fieldsOf: (item: Item) => readonly string[], reasons: Readonly<Record<string, string>>) {
  const uses = new Map<string, { item: Item; path: string[] }[]>()
  for (const item of items) for (const path of [...pathsOf(item.stored), ...fieldsOf(item).filter(field => !(field in item.stored)).map(field => [field])]) {
    const name = nameOf(item.kind, path)
    uses.set(name, [...uses.get(name) ?? [], { item, path }])
  }
  const dead = [...uses].filter(([, found]) => {
    const stored = found.map(({ item, path }) => read(item.stored, path)).filter(value => value !== undefined)
    return !found.some(({ item, path }) => changes(draw, item, path, [...stored, ...choicesOf(item.kind, path), ...resized(read(item.stored, path))]))
  }).map(([name]) => name)
  return {
    dead: dead.filter(name => !(name in reasons)).map(name => `${name} changes nothing on any board`).sort(),
    stale: Object.keys(reasons).filter(name => !dead.includes(name)),
  }
}
