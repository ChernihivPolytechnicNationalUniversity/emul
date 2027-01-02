import { addressableLeds } from "@/schematic/addressable-led"
import { withPadClasses } from "@/schematic/mcu-model"
import { jumperLayout, jumperPatterns, POST_NAME_MM, postLegends } from "@/schematic/jumper"
import { headerNameReach } from "@/schematic/pin-header"
import { PIN_NAME_CELLS, PIN_NAME_OFFSET_CELLS, PRINTED_ADVANCE_EM } from "@/schematic/printed-text"
import { displayPanels } from "@/schematic/display-panel"
import { buttonPackages } from "@/schematic/push-button"
import { encoderSize } from "@/schematic/push-encoder"
import { slideOffset, slideCases } from "@/schematic/slide-switch"
import { ledBody, smdLedColors } from "@/schematic/smd-led"
import { positionCount } from "@/schematic/switch-position"
import type { BoardCard, BodyShape, ComponentDef, PartDef, PinDef, Point } from "@/schematic/types"
import { MM_PER_CELL as pitch } from "@/schematic/usb-connectors"
import { joystickButtons } from "./controls"
import { assemblyHeader } from "./headers"
import { postedJumpers } from "./jumper-posts"
import { cameFromReader, cells, changesOver, frameOrigin, inFrame, joystickReach, onCablePlate, populatedLayout, postPins, type BoardLayout, type Placement } from "./layout"
import { penetration, turnedBy } from "@/schematic/oriented-box"
import { focusItems, partBoxes } from "./focus"
import { centeredSocket } from "./ports"
import { ribbonBounds } from "./ribbon-shape"
import { sealBoard, type NameReach } from "./seal"
import { boardSilhouette } from "./silhouette"

export { boardLayoutOf } from "./seal"

export type BoardPin = Omit<PinDef, "x" | "y">
type Device<T extends PartDef["type"], Placed extends string = never> = Omit<Extract<PartDef, { type: T }>, "x" | "y" | Placed>
export type BoardPart =
  | Device<"led", "style" | "smd" | "d" | "mix"> | Device<"button", "size" | "face"> | Device<"switch", "span" | "vertical" | "throws">
  | Device<"usb"> | Device<"dc"> | Device<"ethernet"> | Device<"link", "w" | "h">
  | Device<"display", "w" | "h"> | Device<"screen", "w" | "h"> | Device<"trimmer"> | Device<"knob", "r"> | Device<"pixel", "size">

export type Footprint = { orientation: "Horizontal" | "Vertical"; rows: readonly (readonly (number | string)[])[]; ribbon?: true }

const electricalKeys = [
  "id","name","retired","description","category","keywords","icon","prefix","defaults","noCopy","derive","fields","bounces","model","hideIdle",
  "pinsAreSockets","chip","onboardBuses","analyser","nativeUsb","ethernet","radios","mcuPower","mcuReset","mcuEnable","mcuBoot0","mcuProgramBoot","mcuVbat","mcuPdrOn","mcuVref","mcuVdda",
  "mcuClocks","mcuMemory","panel","info","datasheet",
] as const satisfies readonly (keyof ComponentDef)[]

export type BoardSpec = Pick<ComponentDef, typeof electricalKeys[number]> & {
  board?: BoardCard
  headers: Record<string, Footprint>
  pins: BoardPin[]
  parts: BoardPart[]
  soon?: string[]
}

const specKeys: ReadonlySet<PropertyKey> = new Set<keyof BoardSpec>([...electricalKeys,"board","headers","pins","parts","soon"])

export const vertical = (...rows: Footprint["rows"]): Footprint => ({ orientation: "Vertical", rows })
export const horizontal = (...rows: Footprint["rows"]): Footprint => ({ orientation: "Horizontal", rows })
export const count = (from: number, to: number, step = 1) =>
  Array.from({ length: Math.floor(Math.abs(to-from)/step)+1 },(_,i) => from+Math.sign(to-from)*i*step)

const near = (a: number, b: number) => Math.abs(a-b) < 1e-6

function onlyOnce<T extends { id: string }>(items: readonly T[], what: string) {
  const byId = new Map<string, T>()
  for (const item of items) {
    if (byId.has(item.id)) throw Error(`Duplicate ${what} ${item.id}`)
    byId.set(item.id,item)
  }
  return byId
}

function span(from: Point, to: Point, id: string) {
  const vertical = near(from.x,to.x)
  if (!vertical && !near(from.y,to.y)) throw Error(`Switch ${id} must lie along the grid`)
  const [a,b] = from.x+from.y < to.x+to.y ? [from,to] : [to,from]
  return { ...a, span: cells((b.x-a.x+b.y-a.y)*pitch), vertical }
}

const throwing = (centre: Point, on: Point, off: Point) => ({ ...centre, span: cells(Math.hypot(on.x-centre.x,on.y-centre.y)*pitch), throws: { on, off } })

function onBoard(p: Placement, x: number, y: number): Point {
  const at = turnedBy(p.angle ?? 0,p)({ x: "mirror" in p && p.mirror ? -x : x,y })
  return { x: cells(at.x), y: cells(at.y) }
}

export function placeBoard(layout: BoardLayout, spec: BoardSpec): Pick<ComponentDef, "width" | "height" | "pins" | "parts"> {
  if (!layout.models.includes(spec.id)) throw Error("The layout does not draw " + spec.id)
  const devices = onlyOnce(spec.parts,"part")
  const contacts = onlyOnce(spec.pins,"pin")
  const headers = new Map(Object.entries(spec.headers))
  const parts = new Map<string, PartDef>()
  const pins = new Map<string, PinDef>()
  const occupied = new Set<string>()
  const from = frameOrigin(layout)
  const placements = inFrame(populatedLayout(layout,spec.id))
  const throwsOver = new Set(spec.model?.flatMap(e => e.kind === "SW" && e.closed === "off" ? [e.part] : []))

  function claim<T extends BoardPart["type"]>(id: string, type: T, geometry: object) {
    const device = devices.get(id)
    if (device?.type !== type || !devices.delete(id)) throw Error(`Invalid or duplicate ${type} ${id}`)
    if (type === "switch" && throwsOver.has(id) && !("throws" in geometry)) throw Error(`${id} needs a change-over part`)
    parts.set(id,{ ...device, ...geometry } as PartDef)
    return device as Extract<BoardPart, { type: T }>
  }

  function contact(id: string, x: number, y: number, { step = 1, bottom = layout.height, labelAt }: { step?: number; bottom?: number; labelAt?: PinDef["labelAt"] } = {}) {
    const at = { x: cells(x), y: cells(y) }
    if (Object.values(at).some(v => !near(v/step,Math.round(v/step)))) throw Error("Off-grid contact " + id)
    const pin = contacts.get(id)
    const key = at.x + "/" + at.y
    const [right,down] = [x+from.x,y+from.y].map(cells)
    const carried = right >= .5 && down >= .5 && right <= cells(layout.width)-.5 && down <= cells(bottom)-.5 || onCablePlate(placements,x,y)
    if (!pin || !contacts.delete(id) || occupied.has(key) || !carried)
      throw Error("Invalid, duplicate or off-board contact " + id)
    occupied.add(key)
    pins.set(id,{ ...pin, ...at, labelAt: labelAt ?? pin.labelAt })
  }

  function connector(p: Extract<Placement, { kind: "PinHeader" | "TemporaryRibbon" }>) {
    const ref = p.ref.replace(/^base:/,"")
    const footprint = headers.get(ref)
    if (!footprint || !headers.delete(ref)) throw Error("Unknown header " + ref)
    const { orientation, rows, ribbon } = footprint
    if (!!ribbon !== (p.kind === "TemporaryRibbon")) throw Error("Unexpected connector " + p.ref)
    if (ribbon && (p.y+ribbonBounds.top >= layout.height || p.y-pitch*2 <= layout.height ||
      p.x+ribbonBounds.left < 0 || p.x+ribbonBounds.right > layout.width)) throw Error(ref + " must straddle the board edge")
    if (!rows[0]?.length || rows.some(row => row.length !== rows[0].length)) throw Error(ref + " needs a rectangular pad grid")
    const numbered = new Map(spec.pins.flatMap(pin => pin.connector === ref && pin.connectorPin !== undefined ? [[pin.connectorPin,pin.id] as const] : []))
    const drawn = new Set<string>()
    rows.forEach((row,i) => row.forEach((pad,j) => {
      const id = typeof pad === "string" ? pad : numbered.get(pad)
      const name = typeof pad === "string" ? pad : ref+"-"+pad
      if (id === undefined || !spec.pins.some(pin => pin.id === id)) throw Error("Pad without a pin " + name)
      if (drawn.has(id)) throw Error("Duplicate pad " + name)
      drawn.add(id)
      const across = (i-(rows.length-1)/2)*pitch
      const along = (j-(row.length-1)/2)*pitch
      const [x,y] = orientation === "Horizontal" ? [p.x+along,p.y-across] : [p.x+across,p.y+along]
      contact(id,x,y,ribbon && { bottom: p.y+ribbonBounds.bottom })
    }))
    const loose = spec.pins.find(pin => pin.connector === ref && !drawn.has(pin.id))
    if (loose) throw Error("Pin without a pad " + loose.id)
  }

  function jumper(p: Extract<Placement, { kind: "Jumper" }>) {
    const { posts } = jumperLayout(p.pattern,[])
    const post = (n: number) => onBoard(p,posts[n-1].x,posts[n-1].y)
    p.posts?.forEach((id,i) => contact(id,post(i+1).x*pitch,post(i+1).y*pitch))
    if (changesOver(p)) {
      claim(p.links[0],"switch",throwing(post(2),post(1),post(3)))
      return
    }
    const fitted = p.links.flatMap((id,i) => {
      const [from,to] = jumperPatterns[p.pattern].choices[i].map(post)
      const { initial } = claim(id,"switch",span(from,to,id))
      const pin = postPins.get(id)
      if (pin) contact(pin,to.x*pitch,to.y*pitch,{ step: .5 })
      return initial?.on ? [i+1] : []
    })
    jumperLayout(p.pattern,fitted)
  }

  function display(p: Extract<Placement, { kind: "DisplayPanel" }>) {
    const { active } = displayPanels[p.package]
    const type = devices.get(p.bind)?.type === "screen" ? "screen" : "display"
    const { backlight } = claim(p.bind,type,{ x: cells(p.x+active.x), y: cells(p.y+active.y), w: cells(active.width), h: cells(active.height) })
    if (!backlight) return
    if (!devices.has(backlight)) {
      if (!spec.model?.some(e => "part" in e && e.part === backlight)) throw Error(`No backlight ${backlight} behind ${p.bind}`)
      return
    }
    claim(backlight,"led",{ x: cells(p.x+active.x+active.width/2), y: cells(p.y+active.y+active.height/2), style: "glow" })
  }

  function checkPositions(p: Extract<Placement, { kind: "SlideSwitch" }>, positions: number) {
    const device = devices.get(p.bind)
    const contacts = spec.model?.flatMap(e => e.kind === "SW" && e.part === p.bind ? [e.closed] : []) ?? []
    const counts = [positionCount(device?.type === "switch" ? device : {}),...contacts.map(closed => typeof closed === "object" ? closed.of : 2)]
    const other = counts.find(count => count !== positions)
    if (other) throw Error(`${p.ref} has ${positions} positions, its circuit ${other}`)
  }

  function onTheBoard(p: Placement) {
    const plate = { x: layout.width/2-from.x,y: layout.height/2-from.y,width: layout.width,height: layout.height,angle: 0 }
    if (partBoxes(p,spec as unknown as ComponentDef).every(box => penetration(box,plate) < -.05))
      throw Error(p.ref+" stands clear of the board")
  }

  for (const p of placements) {
    const at = { x: cells(p.x), y: cells(p.y) }
    switch (p.kind) {
      case "TemporaryRibbon":
      case "PinHeader": connector(p); break
      case "Pin": contact(p.bind,p.x,p.y,{ labelAt: p.labelSide && (p.labelSide === "Left" ? "left" : "right") }); break
      case "Joystick":
        for (const [way,id] of Object.entries(joystickButtons)) {
          const x = way === "left" ? -1 : way === "right" ? 1 : 0, y = way === "up" ? -1 : way === "down" ? 1 : 0
          claim(id,"button",{ ...onBoard(p,x*joystickReach,y*joystickReach), size: 1.1 })
        }
        break
      case "PushButton": claim(p.bind,"button",{ ...at, size: cells(buttonPackages[p.package].capWidth) }); break
      case "SlideSwitch": {
        const slide = slideCases[p.package]
        checkPositions(p,slide.positions)
        const travel = slideOffset(slide,slide.positions-1)
        claim(p.bind,"switch",throwing(at,onBoard(p,travel,0),onBoard(p,-travel,0)))
        break
      }
      case "SolderBridge": {
        const pad = p.pads === 3 ? p.width/3 : p.width/4
        const [first,last] = [onBoard(p,-pad,0),onBoard(p,pad,0)]
        claim(p.bind,"switch",p.pads === 3 ? throwing(at,first,last) : span(first,last,p.bind))
        break
      }
      case "Jumper": jumper(p); break
      case "UsbConnector":
      case "DcConnector":
      case "EthernetConnector": {
        const { x,y } = centeredSocket(spec,p.bind)
        onTheBoard(p)
        claim(p.bind,p.kind === "UsbConnector" ? "usb" : p.kind === "DcConnector" ? "dc" : "ethernet",{ x: cells(p.x+x*pitch), y: cells(p.y+y*pitch) })
        break
      }
      case "AddressableLed": claim(p.bind,"pixel",{ ...at, size: cells(addressableLeds[p.package].body) }); break
      case "Trimmer": claim(p.bind,"trimmer",at); break
      case "PushEncoder":
        claim(p.bind,"knob",{ ...at, r: cells(encoderSize(p.shaft).width/2) })
        claim(p.push,"button",{ ...at, size: cells(encoderSize("Flat").width/2) })
        break
      case "DisplayPanel": display(p); break
      case "MembraneKey": claim(p.bind,"button",{ ...at, size: cells(p.width) }); break
      case "FfcTail":
      case "SealedProbe": onTheBoard(p); break
      case "SmdLed": {
        const { color } = claim(p.bind,"led",{ ...at, style: "package", smd: { lengthMm: p.length, widthMm: ledBody(p.length).width, angle: p.angle ?? 0 } })
        if (color !== smdLedColors[p.color]) throw Error(`The colour of ${p.bind} differs from its LED`)
        break
      }
      case "ZeroOhmLink": claim(p.bind,"switch",span(onBoard(p,-p.width/4,0),onBoard(p,p.width/4,0),p.bind)); break
      case "ZeroOhmSelector": claim(p.bind,"switch",throwing(at,onBoard(p,p.width/3,0),onBoard(p,-p.width/3,0))); break
      case "ChipResistor": {
        if (p.bind === undefined) break
        const upright = (p.angle ?? 0)%180 !== 0
        const [w,h] = [cells(p.width),cells(p.height ?? p.width)]
        claim(p.bind,"link",{ ...at, w: upright ? h : w, h: upright ? w : h })
        break
      }
    }
  }
  const missing = [...headers.keys(),...devices.keys(),...contacts.keys()]
  if (missing.length) throw Error("Missing connections " + missing.join(", "))
  const areas = new Set(spec.soon)
  for (const { name } of layout.soon) if (!areas.delete(name)) throw Error("Unexpected reservation " + name)
  if (areas.size) throw Error("Missing reservations " + [...areas].join(", "))
  const bottom = Math.max(layout.height,...layout.parts.flatMap(p => p.kind === "TemporaryRibbon" ? [p.y+ribbonBounds.bottom] : []))
  return {
    width: Math.ceil(cells(layout.frame?.width ?? layout.width)), height: Math.ceil(cells(layout.frame?.height ?? bottom)),
    pins: spec.pins.map(p => pins.get(p.id)!), parts: spec.parts.map(p => parts.get(p.id)!),
  }
}

const outward: Record<PinDef["side"], Point> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } }

function postNameReach(p: Extract<Placement, { kind: "Jumper" }>, { x, y, side }: PinDef): number[] {
  const { posts } = jumperLayout(p.pattern,[])
  const { x: dx, y: dy } = outward[side]
  return postLegends(p.pattern,p.postLabels ?? [],pitch,p.postLabelSize ?? POST_NAME_MM,p.mirror,p.angle).flatMap(name => {
    const post = onBoard(p,posts[name.post-1].x,posts[name.post-1].y)
    if (!near(post.x,x) || !near(post.y,y)) return []
    const length = (name.anchor === "end" ? -1 : 1)*name.text.length*PRINTED_ADVANCE_EM*name.size
    const tip = turnedBy(name.angle,name)({ x: length,y: 0 })
    const end = onBoard({ ...p, mirror: false },tip.x,tip.y)
    const reach = (end.x-x)*dx+(end.y-y)*dy
    return reach > 0 ? [reach] : []
  })
}

const singleNameReach = ({ id, label, labelAt, side }: PinDef): number[] =>
  labelAt === side && (side === "left" || side === "right") ? [PIN_NAME_OFFSET_CELLS+(label || id).length*PRINTED_ADVANCE_EM*PIN_NAME_CELLS] : []

const nameReach = (layout: BoardLayout): NameReach => (def,pin,side) => {
  const contact = def.pins.find(({ id }) => id === pin)
  const reaches = inFrame(layout).flatMap(p => {
    if (p.kind === "Pin") return p.bind === pin && contact ? singleNameReach(contact) : []
    if (p.kind === "Jumper") return contact ? postNameReach(p,contact) : []
    if (p.kind !== "PinHeader") return []
    const header = assemblyHeader(def,p)
    if (!header.rows.some(row => row.some(contact => contact.id === pin))) return []
    if ((header.orientation === "Horizontal") !== (side === "top" || side === "bottom")) return []
    return headerNameReach(header,side === "left" || side === "bottom" ? "Left" : "Right") ?? []
  })
  return reaches.length ? Math.max(...reaches) : null
}

const padsOf = ({ pins }: BoardSpec, headers: BoardSpec["headers"]) => Object.fromEntries(Object.entries(headers).map(([ref,{ rows }]) =>
  [ref,rows.flat().map(pad => typeof pad === "string" ? pad : pins.find(p => p.connector === ref && p.connectorPin === pad)!.id)]))

function printedNumbers(layout: BoardLayout, { pins }: BoardSpec) {
  const numbered = new Set(layout.parts.flatMap(p => p.kind === "PinHeader" && p.numbers ? [p.ref] : []))
  if (!numbered.size) return {}
  return { numbers: Object.fromEntries(pins.flatMap(pin => pin.connector && numbered.has(pin.connector) && pin.connectorPin !== undefined ? [[pin.id,String(pin.connectorPin)]] : [])) }
}

function coveredAreas(layout: BoardLayout, def: ComponentDef) {
  const origin = frameOrigin(layout)
  return focusItems(layout,def).map(({ box: { x,y,width,height } }) => ({
    x: cells(x-origin.x-width/2), y: cells(y-origin.y-height/2), w: cells(width), h: cells(height),
  }))
}

export function boardDef(layout: BoardLayout, spec: BoardSpec): ComponentDef {
  if (!cameFromReader(layout)) throw Error("The layout of "+spec.id+" must come from readLayout, unchanged")
  const stated = Reflect.ownKeys(spec).find(key => !specKeys.has(key))
  if (stated !== undefined) throw Error(`${spec.id} may not state its ${String(stated) || '""'}: what the field draws of a board comes from its layout`)
  const { headers, soon: _soon, board, ...electrical } = spec
  if (electrical.category === "boards" && !board) throw Error(spec.id+" needs its board card")
  const placed = { ...electrical, ...placeBoard(layout,spec), body: [], assembly: { headers: padsOf(spec,headers), ...printedNumbers(layout,spec) } }
  const reference: BodyShape[] = board ? [] : [{ type: "text", x: placed.width/2, y: Math.min(0,cells(-frameOrigin(layout).y))-.25, text: "{ref}", size: .3, muted: true }]
  return sealBoard(withPadClasses({ ...placed, body: [...boardSilhouette(layout,placed),...reference] }),board,layout,spec,nameReach(layout),(def) => postedJumpers(layout,def),(def) => coveredAreas(layout,def))
}
