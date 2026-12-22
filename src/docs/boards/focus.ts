import { dcGeometry } from "@/schematic/dc-jack"
import { icPackageSize } from "@/schematic/ic-package"
import { jumperPatterns } from "@/schematic/jumper"
import { rotatedSize } from "@/schematic/part-label"
import { HEADER_LANE_CELLS } from "@/schematic/pin-header"
import { buttonPackages } from "@/schematic/push-button"
import { slidePackages } from "@/schematic/slide-switch"
import { LED_WIDTH_RATIO } from "@/schematic/smd-led"
import type { ComponentDef, Point } from "@/schematic/types"
import { MM_PER_CELL as pitch, USB_TURN, usbGeometry } from "@/schematic/usb-connectors"
import { assemblyHeader, type BoardLayout, type Placement } from "./model"
import { centeredSocket } from "./ports"

const processors: Record<string,string> = {
  "arduino-uno": "ZU4", "arduino-nano": "IC3", "weact-blackpill-f411": "U1", "olimex-stm32-h405": "U1",
  "nucleo-f429zi": "U8", "stm32f4-discovery": "U4", "netduino-plus-2": "U4", "open746i-c": "core:U1",
}
const landmarks = new Set(["IcPackage","Transformer","Crystal","ElectrolyticCan","Accelerometer","Inductor"])
type Box = Point & { width: number; height: number }
export type Emphasis = { opacity: number; tier?: "simple" | "silhouette" }

export function indicatorLength(part: Extract<Placement,{kind:"SmdLed"}>, px: number) {
  const minimum = part.ref.includes(":") ? 13 : 16
  return Math.min(part.width*1.9,Math.max(part.width,minimum/px))
}

function bounds(p: Placement, source: ComponentDef): Box {
  const box = (width: number,height: number,angle = p.angle ?? 0) => ({ x: p.x,y: p.y,...rotatedSize(width,height,angle) })
  switch (p.kind) {
    case "TemporaryRibbon":
    case "PinHeader": {
      const h = assemblyHeader(source,p)
      const along = h.rows[0].length*pitch
      const across = (1+(h.rows.length-1)*(h.rowPitch ?? 1))*pitch
      const lane = pitch*(.25+(h.table?.depths ? Math.max(...h.table.depths) : HEADER_LANE_CELLS*(h.table ? h.rows.length : 1)))
      const both = !h.table && h.rows.length > 1 && h.layout === "individual"
      const shift = both ? 0 : (h.labelSide === "Left" ? -1 : 1)*lane/2
      const width = across+lane*(both ? 2 : 1)
      return h.orientation === "Horizontal" ? { x:p.x, y:p.y-shift, width:along, height:width } : { x:p.x+shift, y:p.y, width, height:along }
    }
    case "Pin": return box(pitch*2,pitch)
    case "SmdLed": {
      const length = p.width
      return box(length*LED_WIDTH_RATIO,length)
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
      const { width,height,angle } = slidePackages[p.bind]
      return box(width,height,angle)
    }
    case "UsbConnector":
    case "DcConnector": {
      const port = centeredSocket(source,p.bind)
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

const windowPx = 48
const edgeBudget = .085
const fullScale = 25
type Reveal = { ref: string; span: number; start: number; detail: number; full: number; landmark: boolean; retained: boolean }

function density(center: Box, boxes: Box[], px: number) {
  const radius = windowPx/(2*px)
  const overlap = (distance: number, size: number) =>
    Math.max(0,Math.min(size,2*radius,radius+size/2-Math.abs(distance))) / size
  let edges = 0
  for (const box of boxes) {
    if (box.width*box.height < center.width*center.height) continue
    const fraction = overlap(box.x-center.x,box.width)*overlap(box.y-center.y,box.height)
    edges += 2*(box.width+box.height)*px*fraction
  }
  return 1.6*edges/(windowPx*windowPx)
}

function clearance(box: Box, reserved: Box[]) {
  let gap = Infinity
  for (const other of reserved) {
    const x = Math.abs(other.x-box.x)-(box.width+other.width)/2
    const y = Math.abs(other.y-box.y)-(box.height+other.height)/2
    gap = Math.min(gap,Math.max(x,y))
  }
  return gap > 0 ? 3/gap : Infinity
}

function schedule(layout: BoardLayout, source: ComponentDef): Reveal[] {
  const reserved: Box[] = [...layout.soon]
  const background = []
  const processor = processors[layout.models[0]]
  for (const p of layout.parts) {
    const box = bounds(p,source)
    if (p.ref === processor || "bind" in p || p.kind === "PinHeader" || p.kind === "TemporaryRibbon" || p.kind === "Joystick" ||
        p.kind === "Jumper" || p.kind === "SolderBridge" || p.kind === "ZeroOhmSelector" || p.kind === "ZeroOhmLink") {
      reserved.push(box)
    } else background.push({ p,box })
  }
  const boxes = background.map(item => item.box)
  return background.map(({ p,box }) => {
    const span = Math.min(box.width,box.height)
    const landmark = landmarks.has(p.kind)
    if (p.kind === "ElectrolyticCan") return { ref:p.ref,span,start:0,detail:4/span,full:24/span,landmark,retained:true }
    const size = (p.kind === "IcPackage" ? 2 : 6)/span
    const load = density(box,boxes,size)
    const crowded = size*Math.max(1,Math.sqrt(load/edgeBudget))
    const clear = Math.max(clearance(box,reserved),landmark ? Math.min(crowded,12/span) : crowded)
    const start = p.kind === "IcPackage" ? size : Math.min(clear,Math.max(12,10/span),fullScale-4)
    const detail = Math.max(start+1,Math.min(10/span,fullScale-3))
    const full = Math.min(fullScale,Math.max(detail+2,15/span))
    return { ref:p.ref,span,start,detail,full,landmark,retained:false }
  })
}

const schedules = new WeakMap<BoardLayout,Map<ComponentDef,Reveal[]>>()

function ramp(value: number, start: number, end: number) {
  const t = Math.max(0,Math.min(1,(value-start)/(end-start)))
  return t*t*(3-2*t)
}

export function focusPlan(layout: BoardLayout, source: ComponentDef, px: number) {
  const plan = new Map<string,Emphasis>()
  if (px >= fullScale) return plan
  let models = schedules.get(layout)
  if (!models) schedules.set(layout,models = new Map())
  let parts = models.get(source)
  if (!parts) models.set(source,parts = schedule(layout,source))
  for (const { ref,span,start,detail,full,landmark,retained } of parts) {
    if (px >= full) continue
    if (retained) {
      plan.set(ref,{ opacity:.65+.35*ramp(px,detail,full) })
      continue
    }
    const size = span*px
    const contrast = .46+(landmark ? .19*ramp(size,10,12) : 0)
    const opacity = ramp(px,start,start+(landmark ? 1 : .5))*(contrast+(1-contrast)*ramp(px,detail,full))
    plan.set(ref,{ opacity,tier:size < 4 ? "silhouette" : "simple" })
  }
  return plan
}

export function pinEmphasis(p: Placement, selected: Placement | undefined, px: number) {
  if (!selected || p.kind !== "PinHeader" && p.kind !== "TemporaryRibbon" && p.kind !== "Pin" && !(p.kind === "UsbConnector" && ["CN5","CN13"].includes(p.ref))) return 1
  const distance = Math.hypot(p.x-selected.x,p.y-selected.y)*px
  return .76+.24*Math.exp(-.5*(distance/64)**2)
}
