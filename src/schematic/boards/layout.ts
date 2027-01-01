import { addressableLeds, type AddressableLedPackage } from "@/schematic/addressable-led"
import { trimmerPackages, type TrimmerPackage } from "@/schematic/trimmer"
import { gasSensorPlastics, gasSensorSizes, type GasSensorPlastic, type GasSensorSize } from "@/schematic/gas-sensor"
import type { ZeroMark } from "@/schematic/fixed-link"
import { displayPanels, type DisplayPanelName } from "@/schematic/display-panel"
import { ffcBoxes, ffcSize } from "@/schematic/ffc-tail"
import type { ChannelRow } from "@/schematic/instrument-case"
import { icLogos, icPackageSize, type IcPackageSpec, type IcPrint } from "@/schematic/ic-package"
import { jumperPatterns, postLegends, type JumperPattern } from "@/schematic/jumper"
import { hasDirection, isMounted, mountedSize, type MountedName, type CrystalForm, type InductorCore, type MountedColor } from "@/schematic/mounted-part"
import { headerPlacements, type HeaderPlacement, type HeaderSide } from "@/schematic/pin-header"
import { buttonColors, buttonPackages, type ButtonColor } from "@/schematic/push-button"
import { encoderDetents, encoderShafts, type EncoderDetents, type EncoderShaft } from "@/schematic/push-encoder"
import { legendSize, membraneSize, sheets, type MembranePackage } from "@/schematic/membrane"
import { probeSize } from "@/schematic/sealed-probe"
import { slideCases } from "@/schematic/slide-switch"
import { smdLedColors, type SmdLedColor } from "@/schematic/smd-led"
import { transducerSizes, type TransducerSize } from "@/schematic/ultrasonic-transducer"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { antennaTraces, type AntennaTrace } from "@/schematic/printed-antenna"
import { radioModules, type RadioModel } from "@/schematic/radio-module"
import { partPolicy } from "@/schematic/part-library"
import { readingFlip, type CasePrint, type PartLabelSpec } from "@/schematic/part-label"
import { MODULE_MM } from "./core-module"
import { boardMarks, type BoardPrint } from "./printing"
import { ribbonBounds } from "./ribbon-shape"

export type Location = { ref: string; x: number; y: number }
type Size = { width: number; height: number }
export type BoardMark = Omit<CasePrint,"angle">
type Printed = { print?: BoardMark }
type ZeroPrinted = { print?: Omit<ZeroMark,"angle"> }
type Labelled = { label?: Partial<PartLabelSpec> & { text: string } }
type Mirrored = { mirror?: boolean }
type Bound = { bind: string }
export type HeaderPart = { kind: "PinHeader"; side?: HeaderSide; table?: true; placement?: HeaderPlacement; showName?: boolean; caption?: string; nameSize?: number; parallelNames?: true; numbers?: true }
type Mounted = { kind: MountedName; bind?: string; width: number; height?: number; color?: MountedColor; pins?: number; form?: CrystalForm; core?: InductorCore }
type Link = Size & Labelled & Mirrored
export type Placement = Location & { angle?: number } & (
  | HeaderPart
  | { kind: "TemporaryRibbon" }
  | { kind: "Pin"; bind: string; labelSide?: "Left" | "Right" }
  | { kind: "RadioModule"; model: RadioModel }
  | { kind: "PrintedAntenna"; trace: AntennaTrace }
  | { kind: "IcPackage" } & IcPackageSpec & { print?: IcPrint } & Labelled & Mirrored
  | Mounted & Printed & Labelled & Mirrored
  | { kind: "PushButton"; package: keyof typeof buttonPackages; capColor?: ButtonColor } & Bound & Printed & Labelled
  | { kind: "Joystick" }
  | { kind: "SlideSwitch"; package: keyof typeof slideCases } & Bound & Labelled & Mirrored
  | { kind: "Jumper"; pattern: JumperPattern; links: string[]; posts?: string[]; postLabels?: string[]; postLabelSize?: number } & Labelled & Mirrored
  | { kind: "SolderBridge"; pads: 2 | 3 } & Bound & Link
  | { kind: "ZeroOhmLink"; } & ZeroPrinted & Bound & Omit<Link, "mirror">
  | { kind: "ZeroOhmSelector" } & Bound & ZeroPrinted & Link
  | { kind: "SmdLed"; color: SmdLedColor; length: number } & Bound & Labelled
  | { kind: "AddressableLed"; package: AddressableLedPackage } & Bound & Labelled & Mirrored
  | { kind: "UsbConnector" | "DcConnector" | "EthernetConnector" } & Bound
  | { kind: "UltrasonicTransducer"; package: TransducerSize } & Labelled
  | { kind: "GasSensor"; package: GasSensorSize; plastic?: GasSensorPlastic } & Labelled
  | { kind: "Trimmer"; package: TrimmerPackage } & Bound & Labelled
  | { kind: "PushEncoder"; push: string; shaft: EncoderShaft; detents: EncoderDetents } & Bound & Labelled
  | { kind: "DisplayPanel"; package: DisplayPanelName } & Bound & Labelled
  | { kind: "FfcTail"; cable: number } & Labelled
  | { kind: "SealedProbe"; cable: number; socket?: true } & Labelled
  | { kind: "Membrane"; package: MembranePackage; cable: number } & Labelled
  | { kind: "MembraneKey"; legend: string } & Bound & Size & Labelled
  | { kind: "InstrumentCase"; channels?: ChannelRow[] } & Size & Printed & Labelled & Mirrored
)
export type Reservation = Location & Size & { name: string; label?: string; angle?: number }
export type Daughter = { profile: "Core746I"; x: number; y: number; print: BoardPrint[] }
export type BoardLayout = Size & {
  version: 1
  /** No board under the parts: the size only bounds the drawing. */
  bare?: true
  frame?: Size & { x: number; y: number }
  models: string[]
  main: string
  mounts?: [x: number, y: number][]
  shieldStep?: number
  print: BoardPrint[]
  modelPrint?: Record<string, Record<string, BoardMark>>
  fittedOn?: Record<string, string>
  parts: Placement[]
  soon: Reservation[]
  daughter?: Daughter
}
const labelDefaults = { size:1.15, side:"bottom", gap:.4, offset:0, angle:0 } as const
export function placementLabel(p: Placement, rotation = 0, mirror = false): PartLabelSpec | undefined {
  if (!("label" in p) || !p.label) return
  const label = { ...labelDefaults, ...p.kind === "SmdLed" && { size:1 }, ...p.label }
  return { ...label,angle:(label.angle+readingFlip(label.angle+rotation,{ turn:rotation,mirror }))%360 }
}

const pitch = MM_PER_CELL
export const cells = (mm: number) => Math.round(mm/pitch*1e4)/1e4

const dimensions = ["width","height"]
const keys = {
  PinHeader: ["side","table","placement","showName","caption","nameSize","parallelNames","numbers"], TemporaryRibbon: [], Pin: ["bind","labelSide"],
  RadioModule: ["model"], PrintedAntenna: ["trace"],
  IcPackage: [...dimensions,"pins","layout","color","print","label","mirror"], Joystick: [],
  PushButton: ["bind","package","capColor","print","label"], SlideSwitch: ["bind","package","label","mirror"],
  Jumper: ["links","pattern","posts","postLabels","postLabelSize","label","mirror"],
  SolderBridge: [...dimensions,"bind","pads","label","mirror"],
  ZeroOhmLink: [...dimensions,"bind","print","label"], ZeroOhmSelector: [...dimensions,"bind","print","label","mirror"],
  SmdLed: ["bind","length","color","label"], AddressableLed: ["bind","package","label","mirror"], UsbConnector: ["bind"], DcConnector: ["bind"], EthernetConnector: ["bind"],
  UltrasonicTransducer: ["package","label"], GasSensor: ["package","plastic","label"], Trimmer: ["bind","package","label"], PushEncoder: ["bind","push","shaft","detents","label"], DisplayPanel: ["bind","package","label"], FfcTail: ["cable","label"],
  SealedProbe: ["cable","socket","label"], Membrane: ["package","cable","label"], MembraneKey: [...dimensions,"bind","legend","label"],
  InstrumentCase: [...dimensions,"channels","print","label","mirror"],
}
function mountedFields(kind: MountedName) {
  return [
    "width",...kind === "ElectrolyticCan" ? [] : ["height"],
    ...kind === "ResistorArray" || kind === "Transistor" ? ["pins"] : [],...kind === "Crystal" ? ["form"] : [],...kind === "Inductor" ? ["core"] : [],
    "color","print","label",...hasDirection(kind) ? ["mirror"] : [],...kind === "ChipResistor" ? ["bind"] : [],
  ]
}
export function placementFields(kind: string): readonly string[] | undefined {
  if (Object.hasOwn(keys,kind)) return keys[kind as keyof typeof keys]
  if (isMounted(kind)) return mountedFields(kind)
}
export const upright: ReadonlySet<string> = new Set(["PinHeader","TemporaryRibbon","Pin","UsbConnector","DcConnector","EthernetConnector","Joystick","DisplayPanel","FfcTail","SealedProbe","Membrane","MembraneKey","InstrumentCase"])
const common = ["ref","x","y","angle"]
const within = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max
const angle = (n: number | undefined) => n === undefined || within(n,0,360) && n < 360
const flag = (value: unknown) => value === undefined || typeof value === "boolean"
const sides = ["top","bottom","left","right"]
const quarter = [0,90,270]
const dimension = (n: number) => within(n,.3,60)
const overhang = 60
const name = (s: unknown) => typeof s === "string" && !!s.trim() && s === s.trim() && s.length <= 100

function checkData(value: unknown, parents = new Set<object>()) {
  if (typeof value === "string" || typeof value === "boolean" || Number.isFinite(value)) return
  if (!value || typeof value !== "object" || parents.has(value)) throw Error("Expected plain board data")
  const list = Array.isArray(value)
  const keys = Reflect.ownKeys(value)
  if (Object.getPrototypeOf(value) !== (list ? Array.prototype : Object.prototype) ||
      list && keys.length !== value.length+1) throw Error("Unexpected assembly container")
  parents.add(value)
  for (const [index,key] of keys.entries()) {
    if (list && key === "length") continue
    const field = Object.getOwnPropertyDescriptor(value,key)!
    if (typeof key !== "string" || list && key !== String(index) || !field.enumerable || !("value" in field))
      throw Error("Expected plain assembly fields")
    checkData(field.value,parents)
  }
  parents.delete(value)
}

function only(value: object, allowed: string[]) {
  if (!value || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) throw Error("Unexpected assembly fields")
}

export function admitted(kind: string, ref = "", models: readonly string[] = []) {
  const policy = partPolicy(kind)
  if (!policy || policy.requires?.some(name => partPolicy(name)?.status !== "approved")) return false
  if (policy.status === "temporary") return policy.only?.ref === ref && models.length === 1 && models[0] === policy.only.board
  return policy.status === "approved"
}

function checkPrint(print: Partial<BoardMark>, fields: string[]) {
  only(print,fields)
  if (!fields.includes("first") && print.scale === undefined) throw Error("A zero marking needs a scale")
  if (fields.includes("first") && !name(print.first) || "second" in print && !name(print.second) ||
      !within(print.scale ?? 95,25,100) || !within(print.x ?? 0,-100,100) || !within(print.y ?? 0,-100,100)) throw Error("Invalid case print")
}

function checkLabel(label: Partial<PartLabelSpec>) {
  only(label,["text","size","side","gap","offset","angle"])
  if (!name(label.text) || label.side !== undefined && !sides.includes(label.side) || !quarter.includes(label.angle ?? 0) ||
      !within(label.size ?? 1,.25,5) || !within(label.gap ?? 0,0,10) || !within(label.offset ?? 0,-30,30)) throw Error("Invalid part label")
}

export function changesOver({ pattern,links }: { pattern: JumperPattern; links: readonly string[] }) {
  return pattern === "Three posts" && links.length === 2 && links[0] === links[1]
}

function checkPart(part: Placement, models: readonly string[]) {
  const fail = (): never => { throw Error("Invalid placement " + part.ref) }
  const kind = part.kind
  if (!admitted(kind,part.ref,models)) fail()
  const fields = placementFields(kind)
  if (!fields) throw Error("Unknown part " + kind)
  only(part, [...common, "kind", ...fields])
  if (!angle(part.angle) || "angle" in part && upright.has(kind)) fail()
  if ("print" in part) {
    const fields = kind.startsWith("ZeroOhm") ? ["scale"] : ["first","second","scale","x","y"]
    if (part.kind === "IcPackage") {
      if (part.print?.angle !== undefined && ![0,90].includes(part.print.angle)) fail()
      if (part.print?.logo !== undefined && !icLogos.includes(part.print.logo)) fail()
      fields.push("angle","logo")
    }
    checkPrint(part.print!,fields)
  }
  if ("label" in part) checkLabel(part.label!)
  if ("mirror" in part && !flag(part.mirror) || "bind" in part && !name(part.bind)) fail()
  switch (part.kind) {
    case "PinHeader":
      if (part.parallelNames !== undefined && (part.parallelNames !== true || part.table)) fail()
      if (part.nameSize !== undefined && !within(part.nameSize,1,1.5)) fail()
      if (!flag(part.showName) || part.table !== undefined && part.table !== true || part.numbers !== undefined && part.numbers !== true ||
        part.side !== undefined && !["Left","Right"].includes(part.side) ||
        part.placement !== undefined && !headerPlacements.includes(part.placement) ||
        part.caption !== undefined && (!name(part.caption) || part.showName === false)) fail()
      break
    case "Pin":
      if (part.labelSide !== undefined && !["Left","Right"].includes(part.labelSide)) fail()
      break
    case "PushButton":
      if (!Object.hasOwn(buttonPackages,part.package) || !Object.hasOwn(buttonColors,part.capColor ?? "Ink")) fail()
      break
    case "SlideSwitch":
      if (!Object.hasOwn(slideCases,part.package)) fail()
      break
    case "SmdLed":
      if (!Object.hasOwn(smdLedColors,part.color) || !within(part.length,.5,4)) fail()
      break
    case "AddressableLed":
      if (!Object.hasOwn(addressableLeds,part.package)) fail()
      break
    case "UltrasonicTransducer":
      if (!Object.hasOwn(transducerSizes,part.package)) fail()
      break
    case "GasSensor":
      if (!Object.hasOwn(gasSensorSizes,part.package) || part.plastic !== undefined && (part.package !== "Ø 16.7" || !Object.hasOwn(gasSensorPlastics,part.plastic))) fail()
      break
    case "Trimmer":
      if (!Object.hasOwn(trimmerPackages,part.package)) fail()
      break
    case "PushEncoder":
      if (!name(part.push) || part.push === part.bind || !encoderShafts.includes(part.shaft) || !encoderDetents.includes(part.detents)) fail()
      break
    case "DisplayPanel":
      if (!Object.hasOwn(displayPanels,part.package)) fail()
      break
    case "FfcTail":
      ffcSize(part.cable)
      break
    case "SealedProbe":
      probeSize(part.cable)
      if (part.socket !== undefined && part.socket !== true) fail()
      break
    case "Membrane":
      if (!Object.hasOwn(sheets,part.package)) fail()
      membraneSize(sheets[part.package].width,sheets[part.package].height,part.cable)
      break
    case "MembraneKey":
      if (!name(part.legend) || !dimension(part.width) || !dimension(part.height) || !(legendSize(part.width,part.height,part.legend) >= 1)) fail()
      break
    case "InstrumentCase":
      if (!within(part.width,5,200) || !within(part.height,5,200)) fail()
      if (part.channels && !(Array.isArray(part.channels) && part.channels.length &&
          part.channels.every(row => Array.isArray(row) && [1,2].includes(row.length) && row.every(name)))) fail()
      break
    case "SolderBridge":
      if (![2,3].includes(part.pads) || !dimension(part.width) || !dimension(part.height)) fail()
      break
    case "ZeroOhmLink":
      if (!dimension(part.width) || !dimension(part.height)) fail()
      break
    case "ZeroOhmSelector":
      if (!dimension(part.width) || !dimension(part.height)) fail()
      break
    case "Jumper":
      if (!Object.hasOwn(jumperPatterns,part.pattern) || !Array.isArray(part.links) ||
          part.links.length !== jumperPatterns[part.pattern].choices.length || !part.links.every(name)) fail()
      if (new Set(part.links).size !== part.links.length && !changesOver(part)) fail()
      if (part.posts && (!Array.isArray(part.posts) || !part.posts.every(name) ||
          part.posts.length !== jumperPatterns[part.pattern].columns*jumperPatterns[part.pattern].rows)) fail()
      if (part.postLabels) {
        if (!Array.isArray(part.postLabels) || !part.postLabels.every(name)) fail()
        if (!within(part.postLabelSize ?? 1.1,.25,pitch/1.2)) fail()
        postLegends(part.pattern,part.postLabels,pitch,part.postLabelSize ?? 1.1)
      } else if (part.postLabelSize !== undefined) fail()
      break
    case "RadioModule":
      if (!Object.hasOwn(radioModules,part.model)) fail()
      break
    case "PrintedAntenna":
      if (!Object.hasOwn(antennaTraces,part.trace)) fail()
      break
    case "IcPackage":
      icPackageSize(part)
      break
    case "Joystick":
    case "TemporaryRibbon":
    case "UsbConnector":
    case "DcConnector":
    case "EthernetConnector":
      break
    default:
      mountedSize(part.kind, { width: part.width, height: part.height, form: part.form, core: part.core, pins: part.pins,
        angle: part.angle ?? 0, color: part.color ?? "Auto", mirror: false, name: part.ref, tier: "full" })
  }
}

export const postPins = new Map([["VBATJ","VBAT"],["VREFJ","VREF+"],
  ...[1,2,3,4].map((n): [string,string] => ["JMP2_"+n,"VCP-"+["TX","RX","CTS","RTS"][n-1]])])

function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze)
    Object.freeze(value)
  }
  return value
}

export const joystickReach = 5.15
export const coreBoot = { x:4.7,y:71.21 }

export function printFields(kind: string): string[] {
  switch (kind) {
    case "BoardLine": return ["length","stroke"]
    case "BoardLogo": return ["logo","scale"]
    case "BoardBracket": return ["text","size","length","stroke","arm","gap","flip","shift","lastArm"]
    default: return ["text","size","inverse","anchor","block"]
  }
}

export const printKinds: readonly string[] = ["BoardText","BoardLogo","BoardLine","BoardBracket"] satisfies BoardPrint["kind"][]

function checkPrints(prints: BoardPrint[], width: number, height: number) {
  if (!Array.isArray(prints)) throw Error("Expected board prints")
  for (const item of prints) {
    const fields = "legend" in item ? ["legend"] : printFields(item.kind)
    if (!printKinds.includes(item.kind) || !admitted(item.kind)) throw Error("Unknown board print " + item.kind)
    only(item,["kind","x","y",..."legend" in item ? [] : ["angle"],...fields])
    if (!within(item.x,0,width) || !within(item.y,0,height) || !angle("angle" in item ? item.angle : undefined)) throw Error("Invalid board print")
    if (item.kind === "BoardText" && "text" in item && (!name(item.text) || !within(item.size,.5,10) || !flag(item.inverse) ||
        item.anchor !== undefined && !["start","middle","end"].includes(item.anchor) || item.block !== undefined && !name(item.block))) throw Error("Invalid board text " + item.text)
    if (item.kind === "BoardLogo" && !within(item.scale ?? 1,.01,10)) throw Error("Invalid board logo")
    if (item.kind === "BoardBracket" && (!name(item.text) || !within(item.size,.5,10) || !within(item.length,1,40) || !flag(item.flip) || !within(item.shift ?? 0,-item.length/2,item.length/2) ||
        !within(item.stroke,.05,1) || !within(item.arm,2*item.stroke,5) || !within(item.lastArm ?? item.arm,2*item.stroke,5) || !within(item.gap,.1,3))) throw Error("Invalid board bracket " + item.text)
    if (item.kind === "BoardLine" && (!within(item.length,.1,60) || !within(item.stroke,.05,5))) throw Error("Invalid board line")
  }
  checkBlocks(prints)
  boardMarks(prints)
}

function checkBlocks(prints: BoardPrint[]) {
  const lines = prints.flatMap(item => "block" in item && item.block ? [item] : [])
  for (const { block,angle = 0 } of lines) {
    const whole = lines.filter(line => line.block === block)
    if (whole.length < 2 || whole.some(line => (line.angle ?? 0) !== angle)) throw Error(`Block ${block} needs two or more lines at one angle`)
  }
}

const marksByModel = (p: Placement) => "print" in p && p.kind !== "PushButton" && p.kind !== "ZeroOhmLink" && p.kind !== "ZeroOhmSelector"

export function populatedLayout(layout: BoardLayout, model: string): BoardLayout {
  if (!layout.fittedOn) return layout
  const { fittedOn, ...common } = layout
  return { ...common, parts: layout.parts.filter(p => !Object.hasOwn(fittedOn,p.ref) || fittedOn[p.ref] === model) }
}

function checkPopulation(data: BoardLayout) {
  if (data.fittedOn === undefined) return
  only(data.fittedOn,data.parts.filter(p => isMounted(p.kind) && !("bind" in p) && p.ref !== data.main).map(p => p.ref))
  for (const [ref,model] of Object.entries(data.fittedOn)) {
    if (data.models.length < 2 || !data.models.includes(model)) throw Error("Invalid population for " + ref)
  }
}

function checkModelPrint(data: BoardLayout) {
  if (data.modelPrint === undefined) return
  only(data.modelPrint,data.models)
  for (const prints of Object.values(data.modelPrint)) {
    const printed = data.parts.filter(marksByModel).map(p => p.ref)
    only(prints,printed)
    for (const print of Object.values(prints)) checkPrint(print,["first","second","scale","x","y"])
  }
}

function checkDaughter(data: BoardLayout) {
  const mount = data.daughter
  if (!data.models.includes("open746i-c")) {
    if (mount !== undefined) throw Error("Unexpected daughterboard")
    return
  }
  if (!mount || mount.profile !== "Core746I") throw Error("Missing Core746I")
  only(mount,["x","y","profile","print"])
  checkPrints(mount.print,MODULE_MM.w,MODULE_MM.h)
  const boot = data.parts.find(p => p.kind === "Pin" && p.bind === "BOOT0")
  if (!boot || Math.abs(boot.x-mount.x-coreBoot.x) > 1e-6 || Math.abs(boot.y-mount.y-coreBoot.y) > 1e-6 ||
      !within(mount.x,0,data.width-MODULE_MM.w) || !within(mount.y,0,data.height-MODULE_MM.h)) throw Error("Invalid Core746I mount")
  for (const p of [...data.parts,...data.soon]) if (p.ref.startsWith("core:") &&
    (!within(p.x,mount.x,mount.x+MODULE_MM.w) || !within(p.y,mount.y,mount.y+MODULE_MM.h))) throw Error("Outside Core746I " + p.ref)
}

function checkFrame(frame: BoardLayout["frame"]) {
  if (frame === undefined) return
  only(frame,["x","y",...dimensions])
  if (!within(frame.x,-500,500) || !within(frame.y,-500,500) ||
      ![frame.width,frame.height].every(side => within(side,pitch,500) && Number.isInteger(cells(side)))) throw Error("Invalid definition frame")
}

export const frameOrigin = ({ frame }: BoardLayout) => ({ x: frame?.x ?? 0,y: frame?.y ?? 0 })

export function inFrame(layout: BoardLayout): Placement[] {
  const { x,y } = frameOrigin(layout)
  return layout.parts.map(p => ({ ...p,x: p.x-x,y: p.y-y }))
}

const tailMargin = pitch/2

export function onCablePlate(parts: readonly Placement[], x: number, y: number, margin = tailMargin) {
  return parts.some(p => {
    if (p.kind !== "FfcTail") return false
    const { plate } = ffcBoxes(p.cable)
    return Math.abs(x-p.x-plate.x) <= plate.width/2-margin+1e-6 && Math.abs(y-p.y-plate.y) <= plate.height/2-margin+1e-6
  })
}

export const standsOnCable = (parts: readonly Placement[], p: Placement) => p.kind === "PinHeader" && onCablePlate(parts,p.x,p.y)

export function readLayout(input: unknown): BoardLayout {
  checkData(input)
  const data = input as BoardLayout
  only(data, ["version","bare","width","height","frame","models","main","mounts","shieldStep","print","modelPrint","fittedOn","parts","soon","daughter"])
  if (data.version !== 1 || !within(data.width,1,500) || !within(data.height,1,500) ||
      !Array.isArray(data.models) || !data.models.length || new Set(data.models).size !== data.models.length ||
      !Array.isArray(data.parts) || !data.parts.length || !Array.isArray(data.soon)) throw Error("Invalid board layout")
  if (data.bare !== undefined && (data.bare !== true || data.print.length || data.soon.length || data.daughter || data.mounts)) throw Error("A part without a board carries only parts")
  const refs = new Set<string>()
  for (const p of [...data.parts,...data.soon]) {
    const tab = "kind" in p && p.kind === "TemporaryRibbon"
    const socket = "kind" in p && (p.kind === "UsbConnector" || p.kind === "DcConnector" || p.kind === "EthernetConnector")
    const inside = within(p.x,0,data.width) && within(p.y,0,tab ? data.height-ribbonBounds.top : data.height) &&
      p.x !== 0 && p.y !== 0 && p.x !== data.width && p.y !== data.height
    const beside = (socket || "kind" in p && (p.kind === "FfcTail" || p.kind === "SealedProbe" || standsOnCable(data.parts,p))) && within(p.x,-overhang,data.width+overhang) && within(p.y,-overhang,data.height+overhang)
    if (!name(p.ref) || refs.has(p.ref) || !(inside || beside)) throw Error("Invalid location " + p.ref)
    refs.add(p.ref)
  }
  data.parts.forEach(part => checkPart(part,data.models))
  checkDaughter(data)
  checkPrints(data.print,data.width,data.height)
  checkModelPrint(data)
  checkPopulation(data)
  checkFrame(data.frame)
  const main = data.parts.find(p => p.ref === data.main)
  if (!main) throw Error("The main part is not on the board")
  if (main.kind !== "IcPackage" && data.parts.some(p => p.kind === "IcPackage")) throw Error("The main part must be an IC package")
  if (data.mounts && !(Array.isArray(data.mounts) && data.mounts.every(at => Array.isArray(at) && at.length === 2 &&
      within(at[0],0,data.width) && within(at[1],0,data.height)))) throw Error("Invalid mounting holes")
  if (data.shieldStep !== undefined && !within(data.shieldStep,6.35,data.height-2.794)) throw Error("Invalid shield step")
  for (const p of data.soon) {
    if (!admitted("Soon")) throw Error("Soon is not admitted")
    only(p,[...common,"name","label",...dimensions])
    if (!name(p.name) || p.label !== undefined && !name(p.label) || !angle(p.angle) ||
        !within(p.width,.3,100) || !within(p.height,.3,100)) throw Error("Invalid reservation " + p.ref)
  }
  const layout = freeze(structuredClone(data))
  read.add(layout)
  return layout
}

const read = new WeakSet<BoardLayout>()

export const cameFromReader = (layout: BoardLayout) => read.has(layout)
