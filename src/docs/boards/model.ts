import { boardHeaders, powerBanks } from "@/components/field/pin-header-catalogue"
import { ribbonBounds } from "@/components/field/temporary-ribbon"
import { MODULE_MM } from "@/schematic/components/open746i-c-art"
import { arduinoUno } from "@/schematic/components/arduino-uno"
import { arduinoNano } from "@/schematic/components/arduino-nano"
import { defs as blackPills } from "@/schematic/components/weact-blackpill"
import { stm32f4Discovery } from "@/schematic/components/stm32f4-discovery"
import { nucleoF429zi } from "@/schematic/components/nucleo-f429zi"
import { olimexStm32H405 } from "@/schematic/components/olimex-stm32-h405"
import { netduinoPlus2 } from "@/schematic/components/netduino-plus-2"
import { open746ic } from "@/schematic/components/open746i-c"
import { GRID } from "@/schematic/grid"
import { icPackageSize, type IcPackageSpec } from "@/schematic/ic-package"
import { jumperLayout, jumperPatterns, type JumperPattern } from "@/schematic/jumper"
import { mountedSize, type MountedName, type CrystalForm, type MountedColor } from "@/schematic/mounted-part"
import { headerGrid, headerPlacements, validateHeader, type Header, type HeaderPlacement, type HeaderSide } from "@/schematic/pin-header"
import { buttonPackages } from "@/schematic/push-button"
import { slidePackages } from "@/schematic/slide-switch"
import { smdLedColors, type SmdLedColor } from "@/schematic/smd-led"
import type { ComponentDef, PartDef } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { partPolicy, sharedParts } from "../field-library"
import { reservationArt } from "./reservations"

export const boardSources = [arduinoUno, arduinoNano, ...blackPills, stm32f4Discovery, nucleoF429zi, olimexStm32H405, netduinoPlus2, open746ic]
type Location = { ref: string; x: number; y: number }
type Size = { width: number; height: number }
type Print = { mark?: string; second?: string; printAngle?: number }
type HeaderPart = { kind: "PinHeader"; side?: HeaderSide; table?: boolean; placement?: HeaderPlacement; showName?: boolean; caption?: string }
type Device = { bind: string }
type Legend = { legend?: string; labelSide?: "top" | "bottom" | "left" | "right"; labelAngle?: 0 | 90 | 270 }
type Mounted = { kind: MountedName; bind?: string; width: number; height?: number; color?: MountedColor; pins?: number; form?: CrystalForm } & Print
export type Placement = Location & { angle?: number } & (
  | HeaderPart
  | { kind: "TemporaryRibbon" }
  | { kind: "Pin"; bind: "BOOT0" | "VCP-TX" | "VCP-RX" }
  | { kind: "IcPackage" } & IcPackageSpec & Print
  | Mounted
  | { kind: "PushButton"; package: keyof typeof buttonPackages; blue?: boolean } & Device & Legend
  | { kind: "Joystick" }
  | { kind: "SlideSwitch"; bind: keyof typeof slidePackages } & Legend
  | { kind: "Jumper"; pattern: JumperPattern; links: string[] }
  | { kind: "SolderBridge"; pads: 2 | 3 } & (Device | { active: boolean }) & Size & Legend
  | { kind: "ZeroOhmLink" | "ZeroOhmSelector"; bind?: string; active: boolean } & Size
  | { kind: "SmdLed"; color: SmdLedColor; width: number } & Device & Legend
  | { kind: "UsbConnector" | "DcConnector" } & Device
)
export type Reservation = Location & Size & { label: string; caption?: string; angle?: number }
export type Daughter = { profile: "Core746I"; x: number; y: number }
export type BoardLayout = Size & { version: 1; models: string[]; parts: Placement[]; soon: Reservation[]; daughter?: Daughter }
type View = { x: number; y: number; scale: number }
const pitch = MM_PER_CELL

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

export function sourceFor(id: string) {
  const source = boardSources.find(s => s.id === id)
  if (!source?.board || source.retired) throw Error("Unknown or retired board " + id)
  return source
}

export function assemblyHeader(source: ComponentDef, part: (HeaderPart | { kind:"TemporaryRibbon" }) & Location): Header {
  const ref = part.ref.replace(/^base:/,"")
  if (part.kind === "TemporaryRibbon") return { name:ref,layout:"individual",...headerGrid(source.pins.filter(p => p.connector === ref)) }
  const board = blackPills.includes(source) ? blackPills[0] : source
  const item = board === open746ic && ref === powerBanks.ref ? powerBanks : boardHeaders.find(h => h.board === board.id && h.ref === ref)
  if (!item) throw Error("Unknown header "+part.ref)
  const header: Header = item
  const side = part.side ?? header.table?.side ?? header.labelSide ?? "Right"
  return { ...header, labelSide: side, table: header.table ? { ...header.table,side } : part.table ? { side,frame:"Open" } : undefined }
}

const mountedNames: readonly string[] = [...sharedParts.Passives, ...sharedParts.Protection, ...sharedParts.Semiconductors, ...sharedParts.Sensors, ...sharedParts.Timing]
const printKeys = ["mark","second","printAngle"]
const dimensions = ["width","height"]
const legendKeys = ["legend","labelSide","labelAngle"]
const keys = {
  PinHeader: ["side","table","placement","showName","caption"], TemporaryRibbon: [], Pin: ["bind"],
  IcPackage: [...dimensions,"pins","layout","color",...printKeys], PushButton: ["bind","package","blue",...legendKeys], Joystick: [],
  Jumper: ["links","pattern"], SlideSwitch: ["bind",...legendKeys], SolderBridge: [...dimensions,"bind","pads","active",...legendKeys],
  ZeroOhmLink: [...dimensions,"bind","active"], ZeroOhmSelector: [...dimensions,"active"],
  SmdLed: ["bind","width","color",...legendKeys], UsbConnector: ["bind"], DcConnector: ["bind"],
}
const mountedKeys = [...dimensions,"pins","form","color",...printKeys]
const common = ["ref","x","y","angle"]
const within = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max
const angle = (n: number | undefined) => n === undefined || within(n,0,360) && n < 360
const dimension = (n: number) => within(n,.3,60)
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

function checkPart(part: Placement) {
  const fail = () => { throw Error("Invalid placement " + part.ref) }
  const kind = part.kind
  const policy = partPolicy(kind)
  const temporary = kind === "TemporaryRibbon" && policy?.status === "temporary" && part.ref === "base:P15"
  if (!policy || !temporary && policy.status !== "approved" || policy.requires?.some(n => partPolicy(n)?.status !== "approved")) fail()
  const fields = Object.hasOwn(keys,kind) ? keys[kind as keyof typeof keys] : kind === "ChipResistor" ? [...mountedKeys,"bind"] : mountedNames.includes(kind) ? mountedKeys : undefined
  if (!fields) throw Error("Unknown part " + kind)
  only(part, [...common, "kind", ...fields])
  if (!angle(part.angle) || "angle" in part && ["PinHeader","TemporaryRibbon","Pin","UsbConnector","DcConnector","SlideSwitch","Joystick"].includes(kind)) fail()
  if ("mark" in part && !name(part.mark) || "second" in part && !name(part.second) || "printAngle" in part && !angle(part.printAngle)) fail()
  if ("legend" in part && !name(part.legend) ||
      "labelSide" in part && !["top","bottom","left","right"].includes(part.labelSide!) ||
      "labelAngle" in part && ![0,90,270].includes(part.labelAngle!)) fail()
  switch (part.kind) {
    case "PinHeader":
      if (part.showName !== undefined && typeof part.showName !== "boolean" ||
        part.side !== undefined && !["Left","Right"].includes(part.side) ||
        part.placement !== undefined && !headerPlacements.includes(part.placement) ||
        part.caption !== undefined && (!name(part.caption) || part.showName === false) ||
        part.table !== undefined && typeof part.table !== "boolean") fail()
      break
    case "Pin":
      if (!["BOOT0","VCP-TX","VCP-RX"].includes(part.bind)) fail()
      break
    case "PushButton":
      if (!Object.hasOwn(buttonPackages,part.package) || part.blue !== undefined && typeof part.blue !== "boolean") fail()
      break
    case "SlideSwitch":
      if (!Object.hasOwn(slidePackages,part.bind)) fail()
      break
    case "SmdLed":
      if (!Object.hasOwn(smdLedColors,part.color) || !dimension(part.width)) fail()
      break
    case "SolderBridge":
      if (("bind" in part) === ("active" in part) || "active" in part && typeof part.active !== "boolean" ||
          ![2,3].includes(part.pads) || !dimension(part.width) || !dimension(part.height)) fail()
      break
    case "ZeroOhmSelector":
    case "ZeroOhmLink":
      if (typeof part.active !== "boolean" || !dimension(part.width) || !dimension(part.height)) fail()
      break
    case "Jumper":
      if (!Object.hasOwn(jumperPatterns,part.pattern) || !Array.isArray(part.links) ||
          part.links.length !== jumperPatterns[part.pattern].choices.length || !part.links.every(name)) fail()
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

export const joyButtons = ["JOY_A","JOY_B","JOY_C","JOY_D","JOY_CTR"]
export const postPins = new Map([["VBATJ","VBAT"],["VREFJ","VREF+"],
  ...[1,2,3,4].map((n): [string,string] => ["JMP2_"+n,"VCP-"+["TX","RX","CTS","RTS"][n-1]])])

const extraAreas: Record<string, string[]> = {
  "stm32f4-discovery": ["CN4 audio output","U9 microphone","SB1","JP2 GND","JP3 GND"],
  "netduino-plus-2": ["J7 Mini JTAG"],
  "nucleo-f429zi": ["JP4 OTG","JP6","JP7"],
}

function checkSource(layout: BoardLayout, source: ComponentDef) {
  const devices = new Map(source.parts.map(p => [p.id,p]))
  const pins = new Map(source.pins.map(p => [p.id,p]))
  const occupied = new Set<string>()
  const claim = (id: string, type: PartDef["type"]) => {
    const device = devices.get(id)
    if (device?.type !== type || !devices.delete(id)) throw Error("Invalid or duplicate " + type + " " + id)
    return "initial" in device && !!device.initial?.on
  }
  function contact(id: string, x: number, y: number, extension = 0) {
    if ([x,y].some(n => Math.abs(n/pitch-Math.round(n/pitch)) > 1e-7)) throw Error("Off-grid contact " + id)
    const key = x.toFixed(4) + "/" + y.toFixed(4)
    if (!pins.delete(id) || occupied.has(key) || !within(x,pitch/2,layout.width-pitch/2) || !within(y,pitch/2,layout.height+extension-pitch/2))
      throw Error("Invalid, duplicate or off-board contact " + id)
    occupied.add(key)
  }
  for (const p of layout.parts) {
    switch (p.kind) {
      case "TemporaryRibbon":
      case "PinHeader": {
        const ribbon = source === open746ic && p.ref === "base:P15"
        if (ribbon !== (p.kind === "TemporaryRibbon")) throw Error("Unexpected connector " + p.ref)
        if (ribbon && (p.y+ribbonBounds.top >= layout.height ||
          p.y-pitch*2 <= layout.height || p.x+ribbonBounds.left < 0 || p.x+ribbonBounds.right > layout.width))
          throw Error("P15 must straddle the board edge")
        const header = assemblyHeader(source,p)
        validateHeader(header)
        const horizontal = header.orientation === "Horizontal"
        header.rows.forEach((row,i) => row.forEach((pin,j) => {
          const actual = pins.get(pin.id)
          if (actual?.kind !== pin.kind || actual.connectorPin !== pin.connectorPin) throw Error("Pin mismatch " + pin.id)
          const across = (i-(header.rows.length-1)/2)*(header.rowPitch ?? 1)*pitch
          const along = (j-(row.length-1)/2)*pitch
          contact(pin.id, p.x+(horizontal ? along : across), p.y+(horizontal ? -across : along),ribbon ? p.y+ribbonBounds.bottom-layout.height : 0)
        }))
        break
      }
      case "Pin": contact(p.bind,p.x,p.y); break
      case "Joystick": joyButtons.forEach(id => claim(id,"button")); break
      case "PushButton": claim(p.bind,"button"); break
      case "SlideSwitch":
      case "SolderBridge": if ("bind" in p) claim(p.bind,"switch"); break
      case "Jumper": {
        const fitted = p.links.flatMap((id,i) => claim(id,"switch") ? [i+1] : [])
        jumperLayout(p.pattern,fitted)
        for (const id of p.links) {
          const post = postPins.get(id)
          if (post && !pins.delete(post)) throw Error("Missing jumper post " + post)
        }
        break
      }
      case "UsbConnector":
        claim(p.bind,"usb")
        break
      case "DcConnector": claim(p.bind,"dc"); break
      case "SmdLed": claim(p.bind,"led"); break
      case "ChipResistor":
      case "ZeroOhmLink": if (p.bind !== undefined) claim(p.bind,"link"); break
    }
  }
  if (devices.size || pins.size) throw Error("Missing connections " + [...devices.keys(), ...pins.keys()].join(", "))
  const areas = new Set([...source.body.flatMap(s => s.type === "soon" ? [s.label] : []), ...extraAreas[source.id] ?? []])
  for (const region of layout.soon) {
    if (!areas.delete(region.label)) throw Error("Unexpected reservation " + region.label)
    reservationArt(source.id,region.ref)
  }
  if (areas.size) throw Error("Missing reservations " + [...areas].join(", "))
}

function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze)
    Object.freeze(value)
  }
  return value
}

export const coreBoot = { x:4.7,y:71.21 }

function checkDaughter(data: BoardLayout) {
  const mount = data.daughter
  if (!data.models.includes(open746ic.id)) {
    if (mount !== undefined) throw Error("Unexpected daughterboard")
    return
  }
  if (!mount || mount.profile !== "Core746I") throw Error("Missing Core746I")
  only(mount,["x","y","profile"])
  const boot = data.parts.find(p => p.kind === "Pin" && p.bind === "BOOT0")
  if (!boot || Math.abs(boot.x-mount.x-coreBoot.x) > 1e-6 || Math.abs(boot.y-mount.y-coreBoot.y) > 1e-6 ||
      !within(mount.x,0,data.width-MODULE_MM.w) || !within(mount.y,0,data.height-MODULE_MM.h)) throw Error("Invalid Core746I mount")
  for (const p of [...data.parts,...data.soon]) if (p.ref.startsWith("core:") &&
    (!within(p.x,mount.x,mount.x+MODULE_MM.w) || !within(p.y,mount.y,mount.y+MODULE_MM.h))) throw Error("Outside Core746I " + p.ref)
}

export function readBoard(input: unknown): BoardLayout {
  checkData(input)
  const data = input as BoardLayout
  only(data, ["version","width","height","models","parts","soon","daughter"])
  if (data.version !== 1 || !within(data.width,1,500) || !within(data.height,1,500) ||
      !Array.isArray(data.models) || !data.models.length || new Set(data.models).size !== data.models.length ||
      !Array.isArray(data.parts) || !data.parts.length || !Array.isArray(data.soon)) throw Error("Invalid board layout")
  const refs = new Set<string>()
  for (const p of [...data.parts,...data.soon]) {
    const tab = "kind" in p && p.kind === "TemporaryRibbon"
    if (!name(p.ref) || refs.has(p.ref) || !(within(p.x,0,data.width) && within(p.y,0,tab ? data.height-ribbonBounds.top : data.height)) ||
      p.x === 0 || p.y === 0 || p.x === data.width || p.y === data.height) throw Error("Invalid location " + p.ref)
    refs.add(p.ref)
  }
  data.parts.forEach(checkPart)
  checkDaughter(data)
  for (const p of data.soon) {
    only(p,[...common,"label","caption",...dimensions])
    if (!name(p.label) || p.caption !== undefined && !name(p.caption) || !angle(p.angle) ||
        !within(p.width,.3,120) || !within(p.height,.3,120)) throw Error("Invalid reservation " + p.ref)
  }
  for (const id of data.models) checkSource(data,sourceFor(id))
  return freeze(structuredClone(data))
}
