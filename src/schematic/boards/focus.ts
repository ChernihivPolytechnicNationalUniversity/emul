import { dcGeometry } from "@/schematic/dc-jack"
import { icPackageSize } from "@/schematic/ic-package"
import { jumperPatterns } from "@/schematic/jumper"
import { rotatedSize } from "@/schematic/part-label"
import { penetration, type OrientedBox } from "@/schematic/oriented-box"
import { HEADER_LANE_CELLS, headerFootprint } from "@/schematic/pin-header"
import { buttonPackages } from "@/schematic/push-button"
import { slidePackages } from "@/schematic/slide-switch"
import { ledBody } from "@/schematic/smd-led"
import { focusEmphasis, focusSchedule, neighbourFade, type FocusBox, type FocusItem, type FocusRole } from "@/schematic/focus"
import type { ComponentDef } from "@/schematic/types"
import { MM_PER_CELL as pitch, USB_TURN, usbGeometry } from "@/schematic/usb-connectors"
import { placementLabel, type BoardLayout, type Placement } from "./layout"
import { assemblyHeader } from "./headers"
import { centeredSocket } from "./ports"

const roles = {
  IcPackage: "package", Transformer: "landmark", Crystal: "landmark", Accelerometer: "landmark", Inductor: "landmark",
  ElectrolyticCan: "anchor", PinHeader: "live", TemporaryRibbon: "live", Pin: "live", Joystick: "live", Jumper: "live",
  SolderBridge: "live", ZeroOhmSelector: "live", ZeroOhmLink: "live", PushButton: "live", SlideSwitch: "live",
  SmdLed: "live", UsbConnector: "live", DcConnector: "live",
  ChipResistor: "minor", ChipCapacitor: "minor", PolarisedCapacitor: "minor", TantalumCapacitor: "minor", ResistorArray: "minor",
  FerriteBead: "minor", Fuse: "minor", EsdSuppressor: "minor", Varistor: "minor", ChipDiode: "minor", Transistor: "minor",
} satisfies Record<Placement["kind"], FocusRole>

export function focusRole(p: Placement, main: string): FocusRole {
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
    case "Pin": return box(pitch,pitch)
    case "SmdLed": {
      const { width,height } = ledBody(p.length)
      return box(width,height)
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
      const { width,height } = slidePackages[p.package]
      return box(width,height)
    }
    case "UsbConnector":
    case "DcConnector": {
      const port = centeredSocket(live(),p.bind)
      const { w,d } = port.type === "dc" ? dcGeometry(port) : usbGeometry(port)
      return box(d,w,USB_TURN[port.side])
    }
    case "IcPackage": {
      const { width,height } = icPackageSize(p)
      return box(width,height)
    }
    default: return box(p.width,p.height ?? p.width)
  }
}

function bounds(p: Placement, source: ComponentDef): FocusBox {
  const body = partBody(p,source)
  if (p.kind === "Pin") return { ...body,width:pitch*2 }
  if (p.kind !== "PinHeader" && p.kind !== "TemporaryRibbon") return { x: p.x,y: p.y,...rotatedSize(body.width,body.height,body.angle) }
  const h = assemblyHeader(source,p)
  const lane = pitch*(.25+(h.table?.depths ? Math.max(...h.table.depths) : HEADER_LANE_CELLS*(h.table ? h.rows.length : 1)))
  const both = !h.table && h.rows.length > 1 && h.layout === "individual"
  const shift = both ? 0 : (h.labelSide === "Left" ? -1 : 1)*lane/2
  const reach = lane*(both ? 2 : 1)
  return h.orientation === "Horizontal" ? { x:p.x, y:p.y-shift, width:body.width, height:body.height+reach } :
    { x:p.x+shift, y:p.y, width:body.width+reach, height:body.height }
}

export function focusItems(layout: BoardLayout, source: ComponentDef): FocusItem[] {
  return layout.parts.map(p => ({ ref: p.ref, role: focusRole(p,layout.main), box: bounds(p,source) }))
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

const contacts = new Set<Placement["kind"]>(["PinHeader","TemporaryRibbon","Pin"])

export function pinEmphasis(p: Placement, selected: Placement | undefined, px: number) {
  if (!selected || !contacts.has(p.kind)) return 1
  return neighbourFade(Math.hypot(p.x-selected.x,p.y-selected.y)*px)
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
