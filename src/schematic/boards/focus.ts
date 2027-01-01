import { addressableLeds } from "@/schematic/addressable-led"
import { displayPanels } from "@/schematic/display-panel"
import { ffcBoxes, ffcSize } from "@/schematic/ffc-tail"
import { instrumentBoxes } from "@/schematic/instrument-case"
import { membraneBoxes, membraneSize, sheets } from "@/schematic/membrane"
import { probeBoxes, probeSize } from "@/schematic/sealed-probe"
import { gasSensorSizes } from "@/schematic/gas-sensor"
import { icPackageSize } from "@/schematic/ic-package"
import { jumperPatterns } from "@/schematic/jumper"
import { rotatedSize } from "@/schematic/part-label"
import { antennaTraces } from "@/schematic/printed-antenna"
import { radioSize } from "@/schematic/radio-module"
import { boxCorners, overhang, penetration, type OrientedBox } from "@/schematic/oriented-box"
import { branchedNames, HEADER_LANE_CELLS, headerFootprint } from "@/schematic/pin-header"
import { buttonPackages } from "@/schematic/push-button"
import { slideCases } from "@/schematic/slide-switch"
import { ledBody } from "@/schematic/smd-led"
import { focusEmphasis, focusSchedule, type FocusBox, type FocusItem, type FocusRole } from "@/schematic/focus"
import type { ComponentDef } from "@/schematic/types"
import { transducerSizes } from "@/schematic/ultrasonic-transducer"
import { MM_PER_CELL as pitch, USB_TURN } from "@/schematic/usb-connectors"
import { encoderSize } from "@/schematic/push-encoder"
import { trimmerPackages } from "@/schematic/trimmer"
import { placementLabel, populatedLayout, type BoardLayout, type Placement } from "./layout"
import { assemblyHeader } from "./headers"
import { centeredSocket, portSize } from "./ports"

const roles = {
  RadioModule: "anchor", PrintedAntenna: "landmark",
  IcPackage: "package", Transformer: "landmark", Crystal: "landmark", Accelerometer: "landmark", Inductor: "landmark",
  ElectrolyticCan: "anchor", PinHeader: "live", TemporaryRibbon: "live", Pin: "live", Joystick: "live", Jumper: "live",
  SolderBridge: "live", ZeroOhmSelector: "live", ZeroOhmLink: "live", PushButton: "live", SlideSwitch: "live",
  SmdLed: "live", AddressableLed: "live", UsbConnector: "live", DcConnector: "live", EthernetConnector: "live", UltrasonicTransducer: "live", GasSensor: "live", Trimmer: "live", PushEncoder: "live", DisplayPanel: "live", FfcTail: "live",
  SealedProbe: "live", Membrane: "live", MembraneKey: "live", InstrumentCase: "live",
  ChipResistor: "minor", ChipCapacitor: "minor", PolarisedCapacitor: "minor", TantalumCapacitor: "minor", ResistorArray: "minor",
  FerriteBead: "minor", Fuse: "minor", EsdSuppressor: "minor", Varistor: "minor", ChipDiode: "minor", Transistor: "minor",
} satisfies Record<Placement["kind"], FocusRole>

function focusRole(p: Placement, main: string): FocusRole {
  if (p.ref === main) return "main"
  return "bind" in p ? "live" : roles[p.kind]
}

export function partBody(p: Placement, source?: ComponentDef): OrientedBox {
  const box = (width: number,height: number,angle = p.angle ?? 0) => ({ x: p.x,y: p.y,width,height,angle })
  const live = () => {
    if (!source) throw Error("A board source is required for " + p.ref)
    return source
  }
  switch (p.kind) {
    case "TemporaryRibbon":
    case "PinHeader": {
      const h = assemblyHeader(live(),p)
      const { across,along } = headerFootprint(h)
      return h.orientation === "Horizontal" ? box(along*pitch,across*pitch) : box(across*pitch,along*pitch)
    }
    case "Pin": return { ...box(pitch,pitch),round: true }
    case "RadioModule": return box(radioSize.width,radioSize.height)
    case "PrintedAntenna": {
      const { width,height } = antennaTraces[p.trace].bounds
      return box(width,height)
    }
    case "SmdLed": {
      const { width,height } = ledBody(p.length)
      return box(width,height)
    }
    case "AddressableLed": {
      const { body,span } = addressableLeds[p.package]
      return box(span,body)
    }
    case "PushButton": {
      const { width,height } = buttonPackages[p.package]
      return box(width,height)
    }
    case "Jumper": {
      const { columns,rows } = jumperPatterns[p.pattern]
      return box(columns*pitch,rows*pitch)
    }
    case "Joystick": return box(17.3,17.3)
    case "SlideSwitch": {
      const { width,height } = slideCases[p.package]
      return box(width,height)
    }
    case "UsbConnector":
    case "DcConnector":
    case "EthernetConnector": {
      const port = centeredSocket(live(),p.bind)
      const { w,d } = portSize(port)
      return box(d,w,USB_TURN[port.side])
    }
    case "UltrasonicTransducer": return { ...box(transducerSizes[p.package],transducerSizes[p.package]),round: true }
    case "GasSensor": return { ...box(gasSensorSizes[p.package],gasSensorSizes[p.package]),round: true }
    case "Trimmer": {
      const { width,height } = trimmerPackages[p.package]
      return box(width,height)
    }
    case "PushEncoder": {
      const { width,height } = encoderSize(p.shaft)
      return box(width,height)
    }
    case "DisplayPanel": {
      const { width,height } = displayPanels[p.package]
      return box(width,height)
    }
    case "FfcTail": {
      const { width,height } = ffcSize(p.cable)
      return box(width,height)
    }
    case "SealedProbe": {
      const { width,height } = probeSize(p.cable,p.socket)
      return box(width,height)
    }
    case "Membrane": {
      const { width,height } = membraneSize(sheets[p.package].width,sheets[p.package].height,p.cable)
      return box(width,height)
    }
    case "IcPackage": {
      const { width,height } = icPackageSize(p)
      return box(width,height)
    }
    default: return box(p.width,p.height ?? p.width)
  }
}

type Piece = Omit<OrientedBox,"angle">

function piecesOf(p: Placement): Piece[] | undefined {
  switch (p.kind) {
    case "FfcTail": return Object.values(ffcBoxes(p.cable))
    case "Membrane": return Object.values(membraneBoxes(sheets[p.package].width,sheets[p.package].height,p.cable))
    case "InstrumentCase": return Object.values(instrumentBoxes(p.width,p.height)).map(piece => p.mirror ? { ...piece,x: -piece.x } : piece)
    case "SealedProbe": {
      const { flange,...rest } = probeBoxes(p.cable,p.socket)
      return [{ ...flange,round: true },...Object.values(rest)]
    }
  }
}

export function partBoxes(p: Placement, source?: ComponentDef): OrientedBox[] {
  return piecesOf(p)?.map(piece => ({ ...piece,x: p.x+piece.x,y: p.y+piece.y,angle: 0 })) ?? [partBody(p,source)]
}

const shells = new Set<string>(["Membrane","InstrumentCase"])
const modules = new Set<string>(["RadioModule","PrintedAntenna"])
export const isShell = (p: { kind: string }) => shells.has(p.kind)
export const isCarrier = (p: { kind: string }) => isShell(p) || modules.has(p.kind)

export function standsOn(carrier: Placement, part: Placement, source?: ComponentDef) {
  if (modules.has(carrier.kind)) {
    if (isCarrier(part) || !part.ref.startsWith(carrier.ref+":")) return false
    const edge = boxCorners(partBody(carrier,source))
    return partBoxes(part,source).every(box => overhang(box,edge) <= 1e-6)
  }
  const { x,y } = part
  return isShell(carrier) && partBoxes(carrier).some(box => Math.abs(x-box.x) <= box.width/2+1e-6 && Math.abs(y-box.y) <= box.height/2+1e-6)
}

function bounds(p: Placement, source: ComponentDef): FocusBox {
  const body = partBody(p,source)
  if (p.kind === "Pin") return { x: p.x,y: p.y,width: pitch*2,height: pitch }
  if (p.kind !== "PinHeader" && p.kind !== "TemporaryRibbon") return { x: p.x,y: p.y,...rotatedSize(body.width,body.height,body.angle),...body.round && { round: true } }
  const h = assemblyHeader(source,p)
  const lane = pitch*(.25+Math.max(h.table?.depths ? Math.max(...h.table.depths) : HEADER_LANE_CELLS*(h.table ? h.rows.length : 1),...h.rows.flat().map(pin => branchedNames(h,pin)?.reach ?? 0)))
  const both = !h.table && h.rows.length > 1 && h.layout === "individual"
  const shift = both ? 0 : (h.labelSide === "Left" ? -1 : 1)*lane/2
  const reach = lane*(both ? 2 : 1)
  return h.orientation === "Horizontal" ? { x:p.x, y:p.y-shift, width:body.width, height:body.height+reach } :
    { x:p.x+shift, y:p.y, width:body.width+reach, height:body.height }
}

export function focusItems(layout: BoardLayout, source: ComponentDef): FocusItem[] {
  const { parts } = populatedLayout(layout,source.id)
  const smallestCan = Math.min(...parts.flatMap(p => p.kind === "ElectrolyticCan" ? [p.width] : []))
  return parts.map(p => ({
    ref: p.ref, role: focusRole(p,layout.main), box: bounds(p,source),
    anchorSpan: p.kind === "ElectrolyticCan" ? smallestCan : undefined,
  }))
}

const schedules = new WeakMap<BoardLayout,Map<ComponentDef,ReturnType<typeof focusSchedule>>>()

function revealsOf(layout: BoardLayout, source: ComponentDef) {
  let models = schedules.get(layout)
  if (!models) schedules.set(layout,models = new Map())
  let reveals = models.get(source)
  if (!reveals) models.set(source,reveals = focusSchedule(focusItems(layout,source),layout.soon.map(({ x,y,width,height,angle }) => ({ x,y,...rotatedSize(width,height,angle ?? 0) }))))
  return reveals
}

export function focusOpacities(layout: BoardLayout, source: ComponentDef, px: number) {
  return revealsOf(layout,source).map(item => [item.ref,focusEmphasis(item,px).opacity] as const)
}

export function focusPlan(layout: BoardLayout, source: ComponentDef, px: number) {
  return new Map(revealsOf(layout,source).filter(item => px < item.full).map(item => [item.ref,focusEmphasis(item,px)]))
}

const ledGap = .2
const captionGap = .1
const longestLed = 60

function clearsCaption(p: Extract<Placement,{ kind: "SmdLed" }>, length: number) {
  const label = placementLabel(p)
  if (!label?.text) return true
  const across = label.side === "top" || label.side === "bottom" ? "height" : "width"
  const reach = (drawn: number) => {
    const { width,height } = ledBody(p.length,drawn)
    return rotatedSize(width,height,p.angle ?? 0)[across]/2
  }
  return reach(length)-reach(p.length) <= label.gap-captionGap
}

export function ledRoom(layout: BoardLayout) {
  const leds = layout.parts.filter(p => p.kind === "SmdLed")
  const lamp = (p: typeof leds[number], length: number) => ({ x: p.x,y: p.y,...ledBody(p.length,length),angle: p.angle ?? 0 })
  return new Map(leds.map(p => {
    const others = leds.filter(o => o !== p)
    const fits = (length: number) => clearsCaption(p,length) && others.every(o => penetration(lamp(p,length),lamp(o,Math.max(length,o.length))) <= -ledGap)
    if (fits(longestLed)) return [p.ref,longestLed]
    let [clear,blocked] = [0,longestLed]
    while (blocked-clear > .001) {
      const middle = (clear+blocked)/2
      if (fits(middle)) clear = middle
      else blocked = middle
    }
    return [p.ref,clear]
  }))
}
