import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import ts from "typescript"
import { layouts } from "../../src/schematic/boards/layouts"
import { placementFields, printFields, readLayout, upright } from "../../src/schematic/boards/layout"
import { bareLayouts } from "../../src/schematic/boards/bare-layouts"
import { moduleLayouts } from "../../src/schematic/boards/module-layouts"
import { cornerOf, ringOf, workingProfile } from "../../src/schematic/boards/profile"
import { isMounted } from "../../src/schematic/mounted-part"
import type { Settings } from "../lib/part-parameters"

const root = resolve(import.meta.dirname, "../..")
const field = (file: string) => resolve(root, "src/components/field", file + ".tsx")
const prints = ["BoardLine", "BoardLogo", "BoardText", "BoardBracket"]
const fileOf = (part: string) => isMounted(part) ? field("MountedParts") : prints.includes(part) ? undefined : field(part)

export function componentProps(parts: readonly string[]) {
  const files = [...new Set(parts.flatMap(part => fileOf(part) ?? []))].filter(existsSync)
  const { config } = ts.parseConfigFileTextToJson("tsconfig.app.json", readFileSync(resolve(root, "tsconfig.app.json"), "utf8"))
  const { options } = ts.parseJsonConfigFileContent({ compilerOptions: config.compilerOptions, files }, ts.sys, root)
  const program = ts.createProgram(files, { ...options, noEmit: true })
  const checker = program.getTypeChecker()
  return new Map(parts.map(part => {
    const source = program.getSourceFile(fileOf(part) ?? "")
    const declared = source?.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === part)
    const first = declared?.parameters[0]
    if (!first) return [part, []]
    const names = checker.getTypeAtLocation(first).getApparentProperties().flatMap(property => {
      if (property.name !== "part") return [property.name]
      return checker.getTypeOfSymbolAtLocation(property, first).getApparentProperties().map(nested => nested.name)
    })
    return [part, [...new Set(names)].sort()]
  }))
}

type Placed = { kind: string } & Record<string, unknown>
const boards = Object.entries({ ...layouts, ...moduleLayouts, ...bareLayouts })

export type BoardValue = { board: string; field: string; value: unknown }

function placedOn(layout: typeof boards[number][1], part: string): Placed[] {
  if (part === "PCB") {
    const corner = cornerOf(layout)
    const size = ringOf(workingProfile(layout)) ? { diameter: layout.width } : { width: layout.width, height: layout.height }
    return [{ kind: part, ...size, ...corner !== undefined && { corner }, ..."shieldStep" in layout && { shieldStep: layout.shieldStep } }]
  }
  const placed = [...layout.parts, ...layout.print, ...layout.daughter?.print ?? [], ...layout.soon.map(area => ({ ...area, kind: "Soon" }))]
  return (placed as unknown as Placed[]).filter(item => item.kind === part && !(part === "BoardText" && "legend" in item))
}

export function boardSamples(part: string): Record<string, unknown>[] {
  return boards.flatMap(([, layout]) => placedOn(layout, part))
}

export function boardValues(part: string): BoardValue[] {
  return boards.flatMap(([board, layout]) => {
    return placedOn(layout, part)
      .flatMap(item => Object.entries(item).filter(([field]) => !["kind", "ref", "x", "y"].includes(field)).map(([field, value]) => ({ board, field, value })))
  })
}

export function boardUses(values: readonly BoardValue[]) {
  const uses = new Map<string, string[]>()
  for (const { board, field } of values) uses.set(field, [...new Set([...uses.get(field) ?? [], board])].sort())
  return uses
}

const nested: Record<string, Record<string, string>> = {
  label: { size: "labelSize", side: "side", gap: "gap", offset: "offset", angle: "labelAngle" },
  print: { scale: "printScale", x: "printX", y: "printY" },
}

const onStep = (distance: number, step: number) => Math.abs(distance / step - Math.round(distance / step)) < 1e-6

export function neededStep(values: readonly number[], steps: readonly number[]) {
  return steps.find(step => values.every(value => onStep(value, step)))
}

export function valueFaults(part: string, values: readonly BoardValue[], types: Settings["types"], controlOf: (field: string) => string, translated: Readonly<Record<string, string>>) {
  const faults = new Set<string>()
  const compare = (board: string, field: string, control: string, value: unknown) => {
    const type = types[control]
    if (!type?.control?.type || typeof value === "object") return
    const { min = -Infinity, max = Infinity } = type.control
    const given = typeof value === "number" && /angle$/i.test(control) && value > 180 ? value - 360 : value
    if (typeof given === "number" && (given < min || given > max)) faults.add(`${part}.${field} is ${given} on ${board}, the control stops at ${given < min ? min : max}`)
    const { min: from = 0, step } = type.control
    if (typeof given === "number" && step && !onStep(given - from, step)) faults.add(`${part}.${field} is ${given} on ${board}, the control moves by ${step}`)
    if (type.options && !type.options.includes(given)) faults.add(`${part}.${field} is ${given} on ${board}, the control has no such choice`)
  }
  for (const { board, field, value } of values) {
    if (`${part}.${field}` in translated) continue
    compare(board, field, controlOf(field), value)
    if (value && typeof value === "object") for (const [key, control] of Object.entries(nested[field] ?? {}))
      if (key in value) compare(board, field + "." + key, control, (value as Record<string, unknown>)[key])
  }
  return [...faults]
}

export function idleChoices(part: string, values: readonly BoardValue[], types: Settings["types"], controlOf: (field: string) => string) {
  const stored = new Map<string, Set<unknown>>()
  for (const { field, value } of values) stored.set(controlOf(field), (stored.get(controlOf(field)) ?? new Set()).add(value))
  return [...stored].filter(([control]) => control !== "package").flatMap(([control, used]) =>
    (types[control]?.options ?? []).filter(option => !used.has(option)).map(option => `${part}.${control}: ${option}`))
}

export function readerAccepts(part: string, stored: object) {
  const holder = { ref: "R1", kind: "ChipResistor", x: 20, y: 20, width: 1.6, height: .8 }
  const at = { ...stored, x: 200, y: 200 }
  const ref = { ref: "T1" }
  const lists = prints.includes(part) ? { print: [{ ...at, kind: part }] } : part === "Soon" ? { soon: [{ ...at, ...ref }] } : { parts: [holder, { ...at, ...ref, kind: part }] }
  const main = part === "IcPackage" ? "T1" : "R1"
  try {
    readLayout({ version: 1, width: 400, height: 400, models: ["arduino-uno"], main, print: [], parts: [holder], soon: [], ...lists })
    return true
  } catch {
    return false
  }
}

type Accepts = (stored: Record<string, unknown>) => boolean

export function readerFaults(part: string, sample: Record<string, unknown>, fields: readonly string[], types: Settings["types"], controlOf: (field: string) => string, accepts: Accepts) {
  const plain = Object.fromEntries(Object.entries(sample).filter(([key]) => !["kind", "ref", "x", "y"].includes(key)))
  if (!accepts(plain)) return [`${part}: the sample itself is refused`]
  const faults: string[] = []
  const paths = fields.flatMap(field => field in nested ? Object.entries(nested[field]).map(([key, control]) => ({ field, key, control })) : [{ field, key: "", control: controlOf(field) }])
  for (const { field, key, control } of paths) {
    const { options, control: { type, min, max, step = 1 } = {} } = types[control] ?? {}
    if (!type) continue
    const takes = (value: unknown) => {
      const turned = typeof value === "number" && /angle$/i.test(control) ? (value % 360 + 360) % 360 : value
      const text = field === "label" ? { text: "A" } : part.startsWith("ZeroOhm") ? {} : { first: "A" }
      const held = { ...text, ...plain[field] as object }
      return accepts({ ...plain, [field]: key ? { ...held, [key]: turned } : turned })
    }
    const name = part + "." + (key ? field + "." + key : field)
    for (const option of options ?? []) if (option !== "Custom" && !takes(option)) faults.push(`${name}: a board refuses ${option}`)
    if (options || /angle$/i.test(control) && takes(45)) continue
    for (const end of [min, max]) if (end !== undefined && !takes(end)) faults.push(`${name}: a board refuses ${end}`)
    if (/angle$/i.test(control)) continue
    if (min !== undefined && takes(+(min - step).toFixed(6))) faults.push(`${name}: a board goes below ${min}`)
    if (max !== undefined && takes(+(max + step).toFixed(6))) faults.push(`${name}: a board goes above ${max}`)
  }
  return faults
}

const areaFields = ["name", "label", "width", "height"]

export function layoutFields(part: string): string[] {
  if (part === "PCB") return ["width", "height", "diameter", "corner", "shieldStep"]
  if (part === "Soon") return [...areaFields, "angle"]
  const own = prints.includes(part) ? printFields(part) : placementFields(part)
  if (!own) return []
  return upright.has(part) ? [...own] : [...own, "angle"]
}

export type Row = {
  part: string
  parameter: string
  control: string
  start: string
  values: string
  field: boolean
  prop: boolean
  boards: string[]
}

function valuesOf({ control = {}, options }: Settings["types"][string]) {
  if (options) return options.join(", ")
  if (control.min === undefined && control.max === undefined) return control.type ?? ""
  return [control.min ?? "", control.max ?? ""].join("–") + ", step " + (control.step ?? "none")
}

export function rowsOf(part: string, { types, args }: Settings, fields: readonly string[], props: readonly string[], uses: ReadonlyMap<string, string[]>): Row[] {
  const controls = Object.keys(types).filter(key => types[key].control?.type && !types[key].table?.disable)
  return [...new Set([...controls, ...fields, ...props])].sort().map(parameter => ({
    part, parameter,
    control: controls.includes(parameter) ? types[parameter].name ?? parameter : "",
    start: controls.includes(parameter) ? JSON.stringify(args[parameter]) ?? "" : "",
    values: controls.includes(parameter) ? valuesOf(types[parameter]) : "",
    field: fields.includes(parameter), prop: props.includes(parameter), boards: uses.get(parameter) ?? [],
  }))
}

const kinds = ["field without a control", "field no board uses", "control no layout can set", "property without a control"] as const
type Kind = typeof kinds[number]
export type Reasons = Record<Kind, Readonly<Record<string, string>>>

function gaps(rows: readonly Row[], covered: Record<string, readonly string[]>) {
  const shown = new Set(rows.filter(row => row.control).map(row => row.parameter))
  const settable = new Set(rows.filter(row => row.field).flatMap(row => [row.parameter, ...covered[row.parameter] ?? []]))
  const placeable = rows.some(row => row.field)
  return rows.flatMap(({ part, parameter, control, field, prop, boards }) => {
    const reach = [parameter, ...covered[parameter] ?? []].some(key => shown.has(key))
    const found: Kind[] = []
    if (field && !reach) found.push("field without a control")
    if (field && !boards.length) found.push("field no board uses")
    if (control && placeable && !settable.has(parameter)) found.push("control no layout can set")
    if (prop && !field && !reach) found.push("property without a control")
    return found.map(kind => ({ part, parameter, kind }))
  })
}

export function tableFaults(rows: readonly Row[], covered: Record<string, readonly string[]>, reasons: Reasons) {
  return gaps(rows, covered).filter(({ part, parameter, kind }) => !reasons[kind][parameter] && !reasons[kind][part + "." + parameter])
    .map(({ part, parameter, kind }) => `${part}.${parameter}: ${kind}`)
}

export function staleReasons(tables: readonly (readonly Row[])[], covered: Record<string, readonly string[]>, reasons: Reasons) {
  const met = new Set(tables.flatMap(rows => gaps(rows, covered)).flatMap(({ part, parameter, kind }) =>
    reasons[kind][part + "." + parameter] ? [`${kind}: ${part}.${parameter}`] : [`${kind}: ${parameter}`]))
  return kinds.flatMap(kind => Object.keys(reasons[kind]).map(name => `${kind}: ${name}`)).filter(entry => !met.has(entry))
}

export function namingFaults(rows: readonly Row[], allowed: Readonly<Record<string, string>>) {
  const faults: string[] = []
  const group = (key: (row: Row) => string, value: (row: Row) => string, say: (name: string, values: Map<string, string[]>) => string) => {
    const found = new Map<string, Map<string, string[]>>()
    for (const row of rows) {
      if (!row.control || key(row) in allowed) continue
      const values = found.get(key(row)) ?? new Map<string, string[]>()
      values.set(value(row), [...values.get(value(row)) ?? [], row.part])
      found.set(key(row), values)
    }
    for (const [name, values] of found) if (values.size > 1) faults.push(say(name, values))
  }
  const list = (values: Map<string, string[]>) => [...values].map(([value, parts]) => `${value} in ${parts.join(", ")}`).join("; ")
  group(row => row.control, row => row.parameter, (name, values) => `${name} has several keys: ${list(values)}`)
  group(row => row.parameter, row => row.control, (key, values) => `${key} has several names: ${list(values)}`)
  return faults
}
