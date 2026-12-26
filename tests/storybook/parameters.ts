export type Rule = { arg: string; eq?: unknown; neq?: unknown; truthy?: boolean }
export type Control = { type?: string; min?: number; max?: number; step?: number }
export type ArgType = { name?: string; description?: string; options?: unknown[]; control?: Control; if?: Rule; table?: { disable?: boolean; category?: string } }
export type Settings = { types: Record<string, ArgType>; args: Record<string, unknown> }

export const vocabulary: Record<string, { name: string; type: string; limits?: [min: number, max: number, step: number] }> = {
  angle: { name: "Angle (°)", type: "range", limits: [-180, 180, 1] },
  printAngle: { name: "Print angle (°)", type: "range", limits: [-180, 180, 1] },
  labelAngle: { name: "Label angle (°)", type: "inline-radio" },
  rotation: { name: "Rotation (°)", type: "inline-radio" },
  mirror: { name: "Mirror", type: "boolean" },
  tier: { name: "Detail", type: "inline-radio" },
  zoom: { name: "Field zoom (%)", type: "range" },
  showLabel: { name: "Show label", type: "boolean" },
  caption: { name: "Label", type: "text" },
  label: { name: "Label", type: "text" },
  labelSize: { name: "Label size (mm)", type: "number", limits: [.25, 5, .05] },
  gap: { name: "Gap (mm)", type: "number", limits: [0, 10, .05] },
  offset: { name: "Along edge (mm)", type: "number", limits: [-30, 30, .05] },
  showPrint: { name: "Show print", type: "boolean" },
  first: { name: "First line", type: "text" },
  second: { name: "Second line", type: "text" },
  printX: { name: "Print X (%)", type: "range", limits: [-100, 100, 1] },
  printY: { name: "Print Y (%)", type: "range", limits: [-100, 100, 1] },
  printScale: { name: "Print scale (%)", type: "range", limits: [25, 100, 1] },
  initial: { name: "", type: "boolean" },
}

export const angleSteps = [1, .5, .25]
const choices = { rotation: [0, 90, 180, 270], labelAngle: [-90, 0, 90], tier: ["auto", "full", "simple", "silhouette"] }
const units = ["mm", "°", "%", "mA", "V", "cells", "px"]
const counts = ["pins", "turns", "bracketStart", "bracketEnd"]
const openEnded = ["bracketStart", "bracketEnd", "width", "height", "diameter", "radius"]

export function parameterFaults({ types, args }: Settings) {
  const faults: string[] = []
  const shown = Object.entries(types).filter(([, t]) => t.control?.type && !t.table?.disable)
  const labels = new Map<string, string>()
  const grouped = shown.filter(([, t]) => t.table?.category).length
  if (grouped && grouped !== shown.length) faults.push("some controls have no group")
  for (const [key, type] of shown) {
    const { name = "", description = "", options, control = {} } = type
    const value = args[key]
    const fail = (text: string) => faults.push(key + " " + text)
    if (!/^[A-Z]/.test(name)) fail("needs a readable name")
    const place = (type.table?.category ?? "") + "/" + name
    if (labels.has(place)) fail("shares its name with " + labels.get(place))
    labels.set(place, key)
    if (!description.trim() || description === name) fail("needs a description of its effect")
    if (/(Mm|Px|Deg)$/.test(name) || name === key) fail("shows its code name")
    if (Object.hasOwn(vocabulary, key)) {
      const { name: label, type: input, limits } = vocabulary[key]
      if (label && name !== label) fail(`is named ${name}, expected ${label}`)
      if (control.type !== input) fail(`uses ${control.type}, expected ${input}`)
      const [min, max, step] = limits ?? []
      const steps = key === "angle" ? angleSteps : [step]
      if (limits && (control.min !== min || control.max !== max || !steps.includes(control.step))) fail("has its own limits")
    }
    if (key in choices && JSON.stringify(options) !== JSON.stringify(choices[key as keyof typeof choices])) fail("has its own choices")
    if (control.type === "number" || control.type === "range") {
      const { min = -Infinity, max = Infinity, step } = control
      const unit = name.match(/\((.+)\)$/)?.[1]
      if (counts.includes(key) ? unit : !units.includes(unit ?? "")) fail("needs a unit")
      if (!step || min === -Infinity || max === Infinity && !openEnded.includes(key)) fail("needs limits and a step")
      if (type.if ? value !== undefined && !Number.isFinite(value) : !Number.isFinite(value)) fail("needs a number to start from")
      if (Number(value) < min || Number(value) > max) fail("starts outside its limits")
    }
    if (options) {
      if (options.length < 2) fail("offers no choice")
      if (new Set(options.map(String)).size !== options.length) fail("repeats a choice")
      if (value !== undefined && ![value].flat().every(v => options.includes(v))) fail("starts from an unknown choice")
    }
    if (type.if && !(type.if.arg in args)) fail("depends on a missing setting")
  }
  return faults
}

const circuit = ["bind", "push", "posts"]
export const controlFor: Record<string, string[]> = {
  angle: ["angle", "rotation"], color: ["color", "capColor"], print: ["showPrint", "showZero"], label: ["showLabel"],
  value: ["initial"], links: ["fitted", "initial"], package: ["package", "width"], length: ["lengthMm"], cable: ["cableMm"], side: ["labelSide"],
  table: ["labels"], gap: ["gap", "textGap"], shift: ["textShift"], showName: ["name"], caption: ["caption", "name"], labelSide: ["labelAt"],
  size: ["size", "package"], postLabels: ["postLabels"], postLabelSize: ["postLabelSize"],
}

export function missingControls(fields: readonly string[], types: Settings["types"]) {
  return fields.filter(field => !circuit.includes(field) &&
    !(controlFor[field] ?? [field]).some(key => types[key]?.control?.type && !types[key].table?.disable))
}

export function listingFaults(groups: Record<string, string[]>, types: Settings["types"]) {
  const listed = Object.values(groups).flat()
  const names = Object.values(types).filter(t => t.control?.type && !t.table?.disable).map(t => t.name!)
  return [
    ...listed.filter(name => !names.includes(name)).map(name => name + " is listed without a control"),
    ...names.filter(name => !listed.includes(name)).map(name => name + " has a control hidden from its page"),
  ]
}

export function visible(types: Settings["types"], name: string, args: Settings["args"]) {
  const rule = types[name].if
  if (!rule) return true
  const value = args[rule.arg]
  if ("eq" in rule) return value === rule.eq
  if ("neq" in rule) return value !== rule.neq
  return !!value === (rule.truthy ?? true)
}
