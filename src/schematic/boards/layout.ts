import { GRID } from "@/schematic/grid"
import type { ZeroMark } from "@/schematic/fixed-link"
import { icPackageSize, type IcPackageSpec } from "@/schematic/ic-package"
import { jumperPatterns, postLegends, type JumperPattern } from "@/schematic/jumper"
import { isMounted, mountedSize, type MountedName, type CrystalForm, type MountedColor } from "@/schematic/mounted-part"
import { headerPlacements, type HeaderPlacement, type HeaderSide } from "@/schematic/pin-header"
import { buttonColors, buttonPackages, type ButtonColor } from "@/schematic/push-button"
import { slidePackages } from "@/schematic/slide-switch"
import { smdLedColors, type SmdLedColor } from "@/schematic/smd-led"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { partPolicy } from "@/schematic/part-library"
import { readable, type CasePrint, type PartLabelSpec } from "@/schematic/part-label"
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
export type HeaderPart = { kind: "PinHeader"; side?: HeaderSide; table?: true; placement?: HeaderPlacement; showName?: boolean; caption?: string }
type Mounted = { kind: MountedName; bind?: string; width: number; height?: number; color?: MountedColor; pins?: number; form?: CrystalForm }
type Link = Size & Labelled & Mirrored
export type Placement = Location & { angle?: number } & (
  | HeaderPart
  | { kind: "TemporaryRibbon" }
  | { kind: "Pin"; bind: string; labelSide?: "Left" | "Right" }
  | { kind: "IcPackage" } & IcPackageSpec & Printed & Labelled & Mirrored
  | Mounted & Printed & Labelled & Mirrored
  | { kind: "PushButton"; package: keyof typeof buttonPackages; capColor?: ButtonColor } & Bound & Printed & Labelled
  | { kind: "Joystick" }
  | { kind: "SlideSwitch"; package: keyof typeof slidePackages } & Bound & Labelled & Mirrored
  | { kind: "Jumper"; pattern: JumperPattern; links: string[]; posts?: string[]; postLabels?: string[]; postLabelSize?: number } & Labelled & Mirrored
  | { kind: "SolderBridge"; pads: 2 | 3 } & (Bound | { value: boolean }) & Link
  | { kind: "ZeroOhmLink"; } & ZeroPrinted & (Bound | { value: boolean }) & Omit<Link, "mirror">
  | { kind: "ZeroOhmSelector"; value: boolean } & ZeroPrinted & Link
  | { kind: "SmdLed"; color: SmdLedColor; length: number } & Bound & Labelled
  | { kind: "UsbConnector" | "DcConnector" } & Bound
)
export type Reservation = Location & Size & { name: string; label?: string; angle?: number }
export type Daughter = { profile: "Core746I"; x: number; y: number; print: BoardPrint[] }
export type BoardLayout = Size & {
  version: 1
  frame?: Size & { x: number; y: number }
  models: string[]
  main: string
  mounts?: [x: number, y: number][]
  print: BoardPrint[]
  modelPrint?: Record<string, Record<string, BoardMark>>
  parts: Placement[]
  soon: Reservation[]
  daughter?: Daughter
}
const labelDefaults = { size:1.15, side:"bottom", gap:.4, offset:0, angle:0 } as const
export function placementLabel(p: Placement, rotation = 0): PartLabelSpec | undefined {
  if (!("label" in p) || !p.label) return
  const label = { ...labelDefaults, ...p.kind === "SmdLed" && { size:1 }, ...p.label }
  return { ...label,angle:rotation ? (label.angle+readable(label.angle+rotation))%360 : label.angle }
}

type View = { x: number; y: number; scale: number }
const pitch = MM_PER_CELL
export const cells = (mm: number) => Math.round(mm/pitch*1e4)/1e4

export function boardView({ width, height }: Size, w: number, h: number): View {
  const scale = Math.min(w / (width+6), h / (height+6), GRID / pitch * 2)
  return { x: (w-width*scale)/2, y: (h-height*scale)/2, scale }
}

export function moveView(view: View, dx: number, dy: number) {
  return { x: view.x+dx, y: view.y+dy, scale: view.scale }
}

export function zoomView(view: View, factor: number, x: number, y: number): View {
  const percent = Math.max(5,Math.min(600,view.scale*factor*pitch*100/GRID))
  const nearest = Math.round(percent)
  const scale = (Math.abs(percent-nearest) < .0001 ? nearest : percent)*GRID/(pitch*100)
  const ratio = scale/view.scale
  return { x: x+(view.x-x)*ratio, y: y+(view.y-y)*ratio, scale }
}

const dimensions = ["width","height"]
const keys = {
  PinHeader: ["side","table","placement","showName","caption"], TemporaryRibbon: [], Pin: ["bind","labelSide"],
  IcPackage: [...dimensions,"pins","layout","color","print","label","mirror"], Joystick: [],
  PushButton: ["bind","package","capColor","print","label"], SlideSwitch: ["bind","package","label","mirror"],
  Jumper: ["links","pattern","posts","postLabels","postLabelSize","label","mirror"],
  SolderBridge: [...dimensions,"bind","pads","value","label","mirror"],
  ZeroOhmLink: [...dimensions,"bind","value","print","label"], ZeroOhmSelector: [...dimensions,"value","print","label","mirror"],
  SmdLed: ["bind","length","color","label"], UsbConnector: ["bind"], DcConnector: ["bind"],
}
const mountedKeys = [...dimensions,"pins","form","color","print","label","mirror"]
export function placementFields(kind: string): readonly string[] | undefined {
  if (Object.hasOwn(keys,kind)) return keys[kind as keyof typeof keys]
  if (isMounted(kind)) return kind === "ChipResistor" ? [...mountedKeys,"bind"] : mountedKeys
}
const upright = new Set(["PinHeader","TemporaryRibbon","Pin","UsbConnector","DcConnector","Joystick"])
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

export function admitted(kind: string, ref: string) {
  const policy = partPolicy(kind)
  if (!policy) return false
  if (policy.status === "temporary") return policy.only === ref
  return policy.status === "approved" && !policy.requires?.some(name => partPolicy(name)?.status !== "approved")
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

function checkState(part: object, fail: () => never) {
  if ("bind" in part === "value" in part || "value" in part && typeof part.value !== "boolean") fail()
}

function checkPart(part: Placement) {
  const fail = (): never => { throw Error("Invalid placement " + part.ref) }
  const kind = part.kind
  if (!admitted(kind,part.ref)) fail()
  const fields = placementFields(kind)
  if (!fields) throw Error("Unknown part " + kind)
  only(part, [...common, "kind", ...fields])
  if (!angle(part.angle) || "angle" in part && upright.has(kind)) fail()
  if ("print" in part) checkPrint(part.print!,kind.startsWith("ZeroOhm") ? ["scale"] : ["first","second","scale","x","y"])
  if ("label" in part) checkLabel(part.label!)
  if ("mirror" in part && !flag(part.mirror) || "bind" in part && !name(part.bind)) fail()
  switch (part.kind) {
    case "PinHeader":
      if (!flag(part.showName) || part.table !== undefined && part.table !== true ||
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
      if (!Object.hasOwn(slidePackages,part.package)) fail()
      break
    case "SmdLed":
      if (!Object.hasOwn(smdLedColors,part.color) || !dimension(part.length)) fail()
      break
    case "SolderBridge":
      checkState(part,fail)
      if (![2,3].includes(part.pads) || !dimension(part.width) || !dimension(part.height)) fail()
      break
    case "ZeroOhmLink":
      checkState(part,fail)
      if (!dimension(part.width) || !dimension(part.height)) fail()
      break
    case "ZeroOhmSelector":
      if (typeof part.value !== "boolean" || !dimension(part.width) || !dimension(part.height)) fail()
      break
    case "Jumper":
      if (!Object.hasOwn(jumperPatterns,part.pattern) || !Array.isArray(part.links) ||
          part.links.length !== jumperPatterns[part.pattern].choices.length || !part.links.every(name)) fail()
      if (new Set(part.links).size !== part.links.length && !changesOver(part)) fail()
      if (part.posts && (!Array.isArray(part.posts) || !part.posts.every(name) ||
          part.posts.length !== jumperPatterns[part.pattern].columns*jumperPatterns[part.pattern].rows)) fail()
      if (part.postLabels) {
        if (!Array.isArray(part.postLabels) || !part.postLabels.every(name)) fail()
        postLegends(part.pattern,part.postLabels,pitch,part.postLabelSize ?? 1.1)
      } else if (part.postLabelSize !== undefined) fail()
      break
    case "IcPackage":
      icPackageSize(part)
      break
    case "Joystick":
    case "TemporaryRibbon":
    case "UsbConnector":
    case "DcConnector":
      break
    default:
      mountedSize(part.kind, { width: part.width, height: part.height, form: part.form, pins: part.pins,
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

function checkPrints(prints: BoardPrint[], width: number, height: number) {
  if (!Array.isArray(prints)) throw Error("Expected board prints")
  for (const item of prints) {
    const fields = item.kind === "BoardLine" ? ["length","stroke"] : item.kind === "BoardLogo" ? ["logo","scale"] :
      item.kind === "BoardBracket" ? ["text","size","length","stroke","arm","gap","flip"] :
      "legend" in item ? ["legend"] : ["text","size","inverse","anchor"]
    if (!admitted(item.kind,"")) throw Error("Unknown board print " + item.kind)
    only(item,["kind","x","y","angle",...fields])
    if (!within(item.x,0,width) || !within(item.y,0,height) || !angle(item.angle)) throw Error("Invalid board print")
    if (item.kind === "BoardText" && "text" in item && (!name(item.text) || !within(item.size,.5,10) || !flag(item.inverse) ||
        item.anchor !== undefined && !["start","middle","end"].includes(item.anchor))) throw Error("Invalid board text " + item.text)
    if (item.kind === "BoardLogo" && !within(item.scale ?? 1,.01,10)) throw Error("Invalid board logo")
    if (item.kind === "BoardBracket" && (!name(item.text) || !within(item.size,.5,10) || !within(item.length,1,500) || !flag(item.flip) ||
        !within(item.stroke,.05,1) || !within(item.arm,2*item.stroke,5) || !within(item.gap,.1,5))) throw Error("Invalid board bracket " + item.text)
    if (item.kind === "BoardLine" && (!within(item.length,.1,500) || !within(item.stroke,.05,5))) throw Error("Invalid board line")
  }
  boardMarks(prints)
}

function checkModelPrint(data: BoardLayout) {
  if (data.modelPrint === undefined) return
  only(data.modelPrint,data.models)
  for (const prints of Object.values(data.modelPrint)) {
    const printed = data.parts.filter(p => "print" in p).map(p => p.ref)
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

export function readLayout(input: unknown): BoardLayout {
  checkData(input)
  const data = input as BoardLayout
  only(data, ["version","width","height","frame","models","main","mounts","print","modelPrint","parts","soon","daughter"])
  if (data.version !== 1 || !within(data.width,1,500) || !within(data.height,1,500) ||
      !Array.isArray(data.models) || !data.models.length || new Set(data.models).size !== data.models.length ||
      !Array.isArray(data.parts) || !data.parts.length || !Array.isArray(data.soon)) throw Error("Invalid board layout")
  const refs = new Set<string>()
  for (const p of [...data.parts,...data.soon]) {
    const tab = "kind" in p && p.kind === "TemporaryRibbon"
    const socket = "kind" in p && (p.kind === "UsbConnector" || p.kind === "DcConnector")
    const inside = within(p.x,0,data.width) && within(p.y,0,tab ? data.height-ribbonBounds.top : data.height) &&
      p.x !== 0 && p.y !== 0 && p.x !== data.width && p.y !== data.height
    const beside = socket && within(p.x,-overhang,data.width+overhang) && within(p.y,-overhang,data.height+overhang)
    if (!name(p.ref) || refs.has(p.ref) || !(inside || beside)) throw Error("Invalid location " + p.ref)
    refs.add(p.ref)
  }
  data.parts.forEach(checkPart)
  checkDaughter(data)
  checkPrints(data.print,data.width,data.height)
  checkModelPrint(data)
  checkFrame(data.frame)
  const main = data.parts.find(p => p.ref === data.main)
  if (!main) throw Error("The main part is not on the board")
  if (main.kind !== "IcPackage" && data.parts.some(p => p.kind === "IcPackage")) throw Error("The main part must be an IC package")
  if (data.mounts && !(Array.isArray(data.mounts) && data.mounts.every(at => Array.isArray(at) && at.length === 2 &&
      within(at[0],0,data.width) && within(at[1],0,data.height)))) throw Error("Invalid mounting holes")
  for (const p of data.soon) {
    if (!admitted("Soon",p.ref)) throw Error("Soon is not admitted")
    only(p,[...common,"name","label",...dimensions])
    if (!name(p.name) || p.label !== undefined && !name(p.label) || !angle(p.angle) ||
        !within(p.width,.3,120) || !within(p.height,.3,120)) throw Error("Invalid reservation " + p.ref)
  }
  return freeze(structuredClone(data))
}
