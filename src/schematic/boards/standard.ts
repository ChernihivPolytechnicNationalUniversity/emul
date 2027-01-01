import { addressableLeds } from "@/schematic/addressable-led"
import { boxCorners, inkInside, overhang, outsideBy, penetration, turnedBy, type OrientedBox, type Point } from "@/schematic/oriented-box"
import { outlinePieces, outlinePoints } from "@/schematic/outline-points"
import { channelPrint, instrumentPrint } from "@/schematic/instrument-case"
import { jumperExtent, POST_NAME_MM, postLegends } from "@/schematic/jumper"
import { partLayout, readable, signedTurn, type BoardView } from "@/schematic/part-label"
import { caseSizes, caseFault, markingFault, type DrawnCase } from "@/schematic/part-standard"
import { headerNameAngle, type HeaderRotation } from "@/schematic/pin-header"
import { firstSideLandY, radioModules, shield } from "@/schematic/radio-module"
import { buttonPackages } from "@/schematic/push-button"
import { trimmerPackages } from "@/schematic/trimmer"
import { gasSensorSizes } from "@/schematic/gas-sensor"
import { slideCases, slidePins } from "@/schematic/slide-switch"
import { displayPanels } from "@/schematic/display-panel"
import { ledBody } from "@/schematic/smd-led"
import { PRINTED_ADVANCE_EM } from "@/schematic/printed-text"
import type { ComponentDef } from "@/schematic/types"
import { transducerSizes } from "@/schematic/ultrasonic-transducer"
import { spelled, uprightMarks } from "@/schematic/silkscreen"
import { MM_PER_CELL, USB_TURN } from "@/schematic/usb-connectors"
import { MODULE_MM } from "./core-module"
import { isCarrier, isShell, partBody, partBoxes, standsOn } from "./focus"
import { assemblyHeader, headerNames, seenHeader, tableNames, type HeaderName } from "./headers"
import { mirrorLayout } from "./mirror"
import { centeredSocket } from "./ports"
import { placementLabel, populatedLayout, standsOnCable, type BoardLayout, type Placement, type Reservation } from "./layout"
import { boardMarks, type BoardPrint } from "./printing"
import { ringOf, workingProfile } from "./profile"
import { reservationArt } from "./reservations"

export type StandardRule = "overlap" | "edge" | "hole" | "angle" | "designator" | "case" | "housing" | "leads" | "marking" | "text height" | "covered text" | "text edge" | "covered print" | "print edge" | "print gap" | "print stub" | "bracket ends" | "far caption" | "covered name" | "pin side" | "pin name size" | "port edge" | "under module" | "separator" | "filled text" | "reading direction"
type StandardFault = { rule: StandardRule; ref: string; detail: string }

const contact = .05
const printGap = .15
const shortestLine = 1
const farthestCaption = 1.5
const portCaptions: Record<string,Placement["kind"]> = { USB: "UsbConnector","USB PWR": "UsbConnector",DC: "DcConnector" }
const capHeight = .75
const descent = .2
const hanging = /[_gjpqy,;()[\]{}|@Q]/
const edgeMounted = new Set(["UsbConnector","DcConnector","EthernetConnector","TemporaryRibbon","FfcTail","SealedProbe","Soon"])
const drilled = new Set<string>(["Mount","Unplated bore","Plated bore","Via"])
const designators: Partial<Record<Placement["kind"],RegExp>> = {
  ChipResistor: /^(?:R|H|SB|JMP)\d+$/, ZeroOhmLink: /^(?:R|H|SB|D)\d+$/, ZeroOhmSelector: /^(?:R|H|SB|JP)\d+$/, ResistorArray: /^(?:RN|RP|RM|R|RR)\d+[A-Z]?$/,
  ChipCapacitor: /^(?:C[A-Z]?|ANT)\d+$/, PolarisedCapacitor: /^P?C[A-Z]?\d+$/, TantalumCapacitor: /^P?C[A-Z]?\d+$/, ElectrolyticCan: /^P?C[A-Z]?\d+$/,
  FerriteBead: /^(?:FB|L)\d+$/, Inductor: /^L\d+$/, Transformer: /^(?:T|U)\d+$/, Fuse: /^F\d+$/, EsdSuppressor: /^(?:D|ESD|U)\d+$/,
  Varistor: /^(?:RV|Z)\d+$/, ChipDiode: /^(?:D|CR)\d+$/, Transistor: /^(?:Q|T|D)\d+$/, Crystal: /^(?:Y|X|Q|CD)\d+$/, Accelerometer: /^U\d+$/,
  IcPackage: /^(?:(?:Z?U|IC|D|Q|T)\d+|VR\d*)$/, SmdLed: /^(?:LED|LD|D)\d+$/, AddressableLed: /^(?:LED|LD|D)\d+$/, PushButton: /^(?:SW|S|B|K)\d+$/, SlideSwitch: /^(?:SW|S)\d+$/, Joystick: /^S\d+$/,
  UsbConnector: /^(?:J|X|CN|P)\d+$/, DcConnector: /^(?:J|X|CN|P)\d+$/, EthernetConnector: /^(?:J|X|CN|P)\d+$/, PinHeader: /^(?:J|X|CN|CON|P|JP|EXT)\d+$/, Jumper: /^(?:JP|JMP|J|P|B)\d+$/, SolderBridge: /^(?:SB|SJ|JP|B)\d+$/,
}
const mayCarryWord = new Set<string>(["SmdLed","PushButton","SlideSwitch","Joystick","UsbConnector","DcConnector","EthernetConnector","PinHeader","Jumper","SolderBridge"])
const readsAsDesignator = /^[A-Z]{1,3}\d+$/

function wrongDesignator({ kind,ref }: Placement) {
  const name = ref.split(/[:.]/).at(-1)!
  return designators[kind]?.test(name) === false && (!mayCarryWord.has(kind) || readsAsDesignator.test(name))
}

const printedOn = (layout: BoardLayout, model: string, p: Placement) => layout.modelPrint?.[model]?.[p.ref] ?? ("print" in p ? p.print : undefined)

type JumperPart = Extract<Placement,{ kind: "Jumper" }>
const legendsOf = (p: JumperPart, view?: BoardView) => postLegends(p.pattern,p.postLabels ?? [],MM_PER_CELL,p.postLabelSize ?? POST_NAME_MM,p.mirror,p.angle,view)

function postNames(p: JumperPart) {
  const turn = p.angle ?? 0, onBoard = turnedBy(turn,p)
  return legendsOf(p).map(({ x,y,text,size,angle,anchor }) => {
    const width = text.length*PRINTED_ADVANCE_EM*size
    const centre = turnedBy(angle,{ x,y })({ x: (anchor === "end" ? -1 : 1)*width/2,y: 0 })
    return { header: p.ref,text,size,box: { ...onBoard(centre),width,height: capHeight*size,angle: turn+angle } }
  })
}

const twoLines = 2.2

function withSecondLine(name: HeaderName, source: ComponentDef): HeaderName {
  const second = source.pins.find(pin => pin.id === name.pin)?.secondaryLabel
  if (!second) return name
  const longer = Math.max(0,second.length-name.text.length)*PRINTED_ADVANCE_EM*name.size
  return { ...name,text: name.text+" "+second,box: { ...name.box,width: name.box.width+2*longer,height: twoLines*name.size } }
}

function mouthOf(box: OrientedBox, source: ComponentDef, bind: string): Point {
  return turnedBy(USB_TURN[centeredSocket(source,bind).side],box)({ x: -box.width/2,y: 0 })
}

function drawnCase(p: Placement): DrawnCase | undefined {
  if (p.kind === "PushButton") {
    const { width,height,leads } = buttonPackages[p.package]
    return { width,height,pins: leads }
  }
  if (p.kind === "SlideSwitch") {
    const { width,height,positions } = slideCases[p.package]
    return { width,height,pins: slidePins(positions) }
  }
  if (p.kind === "SmdLed") return ledBody(p.length)
  if (p.kind === "AddressableLed") {
    const { body } = addressableLeds[p.package]
    return { width: body,height: body }
  }
  if (p.kind === "Trimmer") return trimmerPackages[p.package]
  if (p.kind === "PushEncoder") {
    const { width,height } = caseSizes.PushEncoder.EC11E
    return { width,height }
  }
  if (p.kind === "UltrasonicTransducer") return { width: transducerSizes[p.package],height: transducerSizes[p.package] }
  if (p.kind === "GasSensor") return { width: gasSensorSizes[p.package],height: gasSensorSizes[p.package] }
  if (p.kind === "DisplayPanel") return displayPanels[p.package]
  if ("width" in p) return { ...p,height: p.height || p.width }
}

function reservedBoxes(model: string, area: Reservation): OrientedBox[] {
  const onBoard = turnedBy(area.angle ?? 0,area)
  return reservationArt(model,area.ref).shapes.map(({ x1,y1,x2,y2 }) => {
    const x = ((x1+x2)/200-.5)*area.width, y = ((y1+y2)/200-.5)*area.height
    return { ...onBoard({ x,y }),
      width: Math.abs(x2-x1)*area.width/100, height: Math.abs(y2-y1)*area.height/100, angle: area.angle ?? 0 }
  })
}

function inkBox(text: string, size: number, centre: Point, angle = 0): OrientedBox {
  const drop = hanging.test(text) ? descent*size : 0
  const turn = angle*Math.PI/180
  return { x: centre.x-drop/2*Math.sin(turn),y: centre.y+drop/2*Math.cos(turn),width: text.length*.6*size,height: capHeight*size+drop,angle }
}

function captionBox(p: Placement): OrientedBox | undefined {
  if (!("label" in p) || !p.label) return
  const { width,height,angle } = p.kind === "Jumper" ? { ...jumperExtent(p.pattern,MM_PER_CELL,p.postLabels,p.postLabelSize ?? POST_NAME_MM),angle: p.angle ?? 0 } : partBody(p)
  const { print } = partLayout(width,height,angle,placementLabel(p))
  if (!print) return
  return inkBox(print.text,print.size,{ x: p.x+print.x,y: p.y+print.y },print.angle)
}

function caseWords(p: Extract<Placement,{ kind: "InstrumentCase" }>) {
  const side = p.mirror ? -1 : 1, rows = p.channels ?? []
  const title = p.print && instrumentPrint(p.width,p.height,p.print,rows)
  const channels = channelPrint(p.width,p.height,rows)
  const turn = title ? title.angle : 0
  const onCase = turnedBy(turn,{ x: p.x+side*(title?.x ?? 0),y: p.y+(title?.y ?? 0) })
  return [
    ...(title ? title.lines : []).map(({ text,size,x,y }) => ({ text,box: inkBox(text,size,onCase({ x: x+text.length*.3*size,y }),turn) })),
    ...channels.names.map(({ text,x,y }) => ({ text,box: inkBox(text,channels.size,{ x: p.x+side*x,y: p.y+y }) })),
  ]
}

function printBoxes(prints: readonly BoardPrint[], { turn,mirror }: BoardView, dx = 0, dy = 0) {
  return uprightMarks(boardMarks(prints),turn,mirror).flatMap((mark,i) => (mark.texts ?? []).map(text => {
    const scale = mark.scale ?? 1, onBoard = turnedBy(mark.angle ?? 0,{ x: dx+mark.x,y: dy+mark.y })
    const width = text.text.length*.6*text.size*scale
    const shift = text.anchor === "start" ? width/2 : text.anchor === "end" ? -width/2 : 0
    const x = text.x*scale+(text.turned ? -shift : shift), y = text.y*scale
    return { print: prints[i],pins: mark.role === "contact" ? mark.pins : undefined,text: text.text,size: text.size*scale,box: inkBox(text.text,text.size*scale,onBoard({ x,y }),(mark.angle ?? 0)+(text.turned ? 180 : 0)) }
  }))
}

type SeenText = { ref: string; text: string; shown: number }

const printsSeen = (prints: readonly BoardPrint[], { turn = 0,mirror }: BoardView): SeenText[] => uprightMarks(boardMarks(prints),turn,mirror)
  .flatMap(mark => mark.role === "logo" ? [] : (mark.texts ?? []).map(({ text,turned }) => ({ ref: "print",text,shown: turn+(mirror ? -1 : 1)*(mark.angle ?? 0)+(turned ? 180 : 0) })))

function namesSeen(p: Placement, source: ComponentDef, view: BoardView): SeenText[] {
  const { turn = 0,mirror } = view
  const label = placementLabel(p,turn,mirror)
  const caption = label ? [{ ref: p.ref,text: label.text,shown: turn+label.angle }] : []
  if (p.kind === "Jumper") return [...caption,...legendsOf(p,view).map(({ text,angle }) => ({ ref: p.ref,text,shown: turn+angleOf(p)+angle }))]
  if (p.kind !== "PinHeader") return caption
  const { header,placement } = seenHeader(source,p,turn as HeaderRotation,mirror)
  const name = p.showName === false ? "" : p.caption ?? header.caption ?? header.name
  return [{ ref: p.ref,text: name,shown: headerNameAngle(placement,header.orientation,view) },
    ...header.rows.flat().map(pin => ({ ref: p.ref,text: pin.label,shown: (header.orientation === "Horizontal") !== !!header.parallelNames ? -90 : 0 }))]
}

export function seenTexts(layout: BoardLayout, source: ComponentDef, view: BoardView): SeenText[] {
  const { parts } = view.mirror ? mirrorLayout(layout,MODULE_MM.w) : layout
  return [...printsSeen(layout.print,view),...printsSeen(layout.daughter?.print ?? [],view),...parts.flatMap(p => namesSeen(p,source,view))]
}

export function readingFaults(texts: readonly SeenText[]): StandardFault[] {
  return texts.filter(({ text,shown }) => spelled.test(text) && readable(shown)).map(({ ref,text,shown }) =>
    ({ rule: "reading direction",ref,detail: text+(Math.abs(signedTurn(shown)) > 135 ? " stands upside down" : " reads downwards, against the names beside it") }))
}

function bracketEnds({ x,y,angle = 0,length,stroke }: Extract<BoardPrint,{ kind: "BoardBracket" }>) {
  const vertical = angle % 180 !== 0
  return [-1,1].map(end => ({ vertical,at: (vertical ? y : x)+end*(length-stroke)/2 }))
}

type Ink = { ref: string; print: BoardPrint; pieces: Point[][] }

function inksOf(prints: readonly BoardPrint[], dx = 0, dy = 0): Ink[] {
  return boardMarks(prints).flatMap((mark,i) => {
    if (!mark.path) return []
    const print = prints[i]
    const scale = mark.scale ?? 1, onBoard = turnedBy(mark.angle ?? 0,{ x: dx+mark.x,y: dy+mark.y })
    const placed = ({ x,y }: Point) => onBoard({ x: x*scale,y: y*scale })
    const name = "logo" in print ? print.logo : "legend" in print ? print.legend : "text" in print ? print.text : "line"
    return [{ ref: `${name} at ${print.x}, ${print.y}`,print,pieces: outlinePieces(mark.path).map(piece => piece.map(placed)) }]
  })
}

type Turned = { ref: string; detail: string }

const angleOf = (p: Placement) => p.angle ?? 0
const squareAngles = (parts: readonly Placement[]): Turned[] => parts.filter(p => angleOf(p) % 45).map(p => ({ ref: p.ref,detail: String(p.angle) }))

const turnTolerance = .1
const radiusTolerance = .05
const fewestInCircle = 3
const awayFrom = (angle: number, step: number) => Math.abs(angle-Math.round(angle/step)*step)

function circlesOf(parts: readonly Placement[], { x,y }: Point) {
  const circles: { kind: string; radius: number; seats: { p: Placement; bearing: number }[] }[] = []
  for (const p of parts) {
    const radius = Math.hypot(p.x-x,p.y-y)
    const seat = { p,bearing: (Math.atan2(p.y-y,p.x-x)*180/Math.PI+360) % 360 }
    const circle = circles.find(c => c.kind === p.kind && Math.abs(c.radius-radius) <= radiusTolerance)
    if (circle) circle.seats.push(seat)
    else circles.push({ kind: p.kind,radius,seats: [seat] })
  }
  return circles.map(({ seats }) => seats.toSorted((a,b) => a.bearing-b.bearing))
}

const middle = (values: readonly number[]) => values.toSorted((a,b) => a-b)[values.length >> 1]

function ringAngles(parts: readonly Placement[], centre: Point): Turned[] {
  return circlesOf(parts.filter(p => !(p.kind === "Pin" || p.kind === "PinHeader")),centre).flatMap(seats => {
    if (seats[0].p.kind !== "AddressableLed" || seats.length < fewestInCircle) return seats
      .filter(({ p,bearing }) => angleOf(p) % 45 && awayFrom(angleOf(p)-bearing,90) > turnTolerance)
      .map(({ p }) => ({ ref: p.ref,detail: `${p.angle} is neither a multiple of 45 nor along its radius` }))
    const quarters = seats.map(({ p,bearing }) => (Math.round((angleOf(p)-bearing)/90)+8) % 4)
    const quarter = middle(quarters)
    const starts = seats.map(({ bearing },i) => bearing-i*360/seats.length)
    const start = middle(starts)
    return seats.flatMap(({ p,bearing },i) => [
      ...awayFrom(angleOf(p)-bearing-quarter*90,360) > turnTolerance ? [{ ref: p.ref,detail: `${angleOf(p)} differs from its circle` }] : [],
      ...Math.abs(starts[i]-start) > turnTolerance ? [{ ref: p.ref,detail: "off the even spacing of its circle" }] : [],
    ])
  })
}

const separator = /[\u00b7\u2022\u2219\u22c5\u2027\u30fb\uff65\u25cf\u25e6\u25aa\u2023|\u00a6]/
const property = /\{\w+\}/

function wordsOf(layout: BoardLayout, source: ComponentDef): { ref: string; text: string }[] {
  const prints = [...layout.print,...layout.daughter?.print ?? []].flatMap(print => (boardMarks([print])[0].texts ?? []).map(({ text }) => ({ ref: "print",text })))
  const parts = layout.parts.flatMap(p => {
    const marking = printedOn(layout,source.id,p)
    const header = p.kind === "PinHeader" ? assemblyHeader(source,p) : undefined
    const texts = ["label" in p ? p.label?.text : undefined,"postLabels" in p ? p.postLabels : undefined,marking && "first" in marking ? [marking.first,marking.second] : undefined,
      header && [header.name,header.caption,header.rowNames,header.positions,header.ranges?.map(range => range.name),Object.values(header.table?.labels ?? {}),
        header.rows.flat().flatMap(pin => [pin.label,pin.secondaryLabel,...pin.branches ?? []])],"caption" in p ? p.caption : undefined,"legend" in p ? p.legend : undefined,"channels" in p ? p.channels : undefined]
    return texts.flat(3).flatMap(text => text ? [{ ref: p.ref,text }] : [])
  })
  return [...prints,...parts,...source.pins.flatMap(pin => [pin.label,pin.secondaryLabel].flatMap(text => text ? [{ ref: pin.id,text }] : [])),
    ...source.parts.flatMap(part => part.type === "usb" || part.type === "dc" || part.type === "ethernet" ? [{ ref: part.id,text: part.label }] : []),
    ...layout.soon.flatMap(area => [area.name,area.label].flatMap(text => text ? [{ ref: area.ref,text }] : []))]
}

function edgeHeaderFaults(layout: BoardLayout, source: ComponentDef, names: HeaderName[], prints: ReturnType<typeof printBoxes>) {
  const faults: StandardFault[] = []
  const replaced = new Set(prints.flatMap(p => p.pins ?? []))
  for (const part of layout.parts) {
    if (part.kind !== "PinHeader") continue
    const header = assemblyHeader(source,part)
    const { rows,orientation,rowPitch = 1 } = header
    const bothSides = rows.length > 1 && header.layout === "individual" && !header.table
    const vertical = orientation === "Vertical"
    const across = vertical ? "x" : "y", along = vertical ? "y" : "x"
    const start = part[across], end = (vertical ? layout.width : layout.height)-start
    const half = (rows.length-1)*rowPitch*MM_PER_CELL/2
    if (Math.min(start,end)-half > 2*MM_PER_CELL+contact || Math.abs(start-end) < contact) continue
    const direction = start < end ? -1 : 1
    const sizes = new Set<number>()
    const check = ({ box,text,size }: Pick<HeaderName,"box" | "text" | "size">) => {
      sizes.add(Number(size.toFixed(4)))
      if (!bothSides && (box[across]-start)*direction > half)
        faults.push({ rule: "pin side",ref: part.ref,detail: text+" between the header and the board edge" })
    }
    const assigned = names.filter(name => name.header === part.ref && !replaced.has(name.pin))
    assigned.forEach(check)
    for (const entry of prints) {
      const { print,box,text,pins } = entry
      if (print.kind !== "BoardText") continue
      const position = (box[along]-part[along])/MM_PER_CELL+(rows[0].length-1)/2
      if (rows.some(row => row.some((pin,j) => {
        if (pins) return pins.includes(pin.id)
        if (Math.abs(position-j) > .5+1e-6) return false
        if ((box[across]-start)*direction <= half && assigned.some(name => name.pin === pin.id)) return false
        return [pin.label,pin.secondaryLabel,pin.id,header.positions?.[j],header.table?.labels?.[pin.id],...pin.branches ?? []]
          .some(label => label?.toUpperCase() === text.toUpperCase())
      }))) check(entry)
    }
    if (sizes.size > 1) faults.push({ rule: "pin name size",ref: part.ref,detail: [...sizes].sort((a,b) => a-b).join(", ")+" mm" })
  }
  return faults
}

function supportedBox(part: Placement, box: OrientedBox) {
  if (part.kind === "RadioModule") {
    const firstLand = firstSideLandY - radioModules[part.model].side[0]/2
    const freeEnd = box.height/2 + Math.min(firstLand,shield.y-shield.height/2)
    return { ...box,...turnedBy(box.angle,box)({ x: 0,y: freeEnd/2 }),height: box.height-freeEnd }
  }
  if (part.kind !== "PushButton") return box
  const { form,capHeight } = buttonPackages[part.package]
  if (form !== "side") return box
  return { ...box,...turnedBy(box.angle,box)({ x: 0,y: -capHeight/2 }),height: box.height-capHeight }
}

export function boardFaults(board: BoardLayout, source: ComponentDef, view: BoardView = {}): StandardFault[] {
  const layout = populatedLayout(board,source.id)
  const faults: StandardFault[] = []
  const fault = (rule: StandardRule, ref: string, detail: string) => faults.push({ rule,ref,detail })
  for (const { ref,text } of wordsOf(layout,source)) {
    if (separator.test(text)) fault("separator",ref,text)
    if (property.test(text)) fault("filled text",ref,text)
  }
  if (view.turn || view.mirror) faults.push(...readingFaults(seenTexts(layout,source,view)))
  const onCable = new Set(layout.parts.filter(p => standsOnCable(layout.parts,p)).map(p => p.ref))
  const carriedBy = new Map(layout.parts.filter(isCarrier).map(carrier => [carrier.ref,new Set(layout.parts.filter(p => p !== carrier && standsOn(carrier,p,source)).map(p => p.ref))]))
  const carries = (a: { ref: string; kind: string }, b: { ref: string }) => a.kind === "FfcTail" && onCable.has(b.ref) || !!carriedBy.get(a.ref)?.has(b.ref)
  const bodies = layout.parts.flatMap(p => partBoxes(p,source).map(box => ({ ref: p.ref, kind: p.kind as string, support: supportedBox(p,box), box: p.kind === "Joystick" ? { ...box,round: true as const } : box })))
  const areas = layout.soon.flatMap(area => reservedBoxes(source.id,area).map(box => ({ ref: area.ref,kind: "Soon",box,support: box })))
  const all = [...bodies,...areas]
  all.forEach((a,i) => all.slice(i+1).forEach(b => {
    const depth = a.ref === b.ref || carries(a,b) || carries(b,a) ? 0 : penetration(a.box,b.box)
    if (depth > contact) fault("overlap",a.ref,b.ref+" by "+depth.toFixed(2)+" mm")
  }))
  const profile = workingProfile(layout)
  const { openings,outline } = profile
  const contour = outlinePoints(outline)
  const cuts = openings.map(hole => ({ kind: hole.kind,box: { x: hole.x,y: hole.y,width: hole.length,height: hole.size,angle: hole.angle,...drilled.has(hole.kind) && { round: true as const } } }))
  const module = layout.daughter && { x: layout.daughter.x+MODULE_MM.w/2,y: layout.daughter.y+MODULE_MM.h/2,width: MODULE_MM.w,height: MODULE_MM.h,angle: 0 }
  for (const p of module ? all : []) {
    const plugged = p.ref.startsWith("core:")
    if (!plugged && p.kind !== "Pin" && penetration(p.box,module!) > contact) fault("under module",p.ref,"sits under the plugged module")
    if (plugged && !edgeMounted.has(p.kind) && overhang(p.support,boxCorners(module!)) > contact) fault("edge",p.ref,"extends past the module")
  }
  const ring = ringOf(profile)
  for (const { ref,detail } of ring ? ringAngles(layout.parts,ring) : squareAngles(layout.parts)) fault("angle",ref,detail)
  layout.parts.forEach(p => {
    if (p.kind !== "UsbConnector" && p.kind !== "DcConnector" && p.kind !== "EthernetConnector") return
    const short = -outsideBy(mouthOf(partBody(p,source),source,p.bind),module && p.ref.startsWith("core:") ? boxCorners(module) : contour)
    if (short > contact) fault("port edge",p.ref,short.toFixed(2)+" mm inside the board")
  })
  for (const p of all) {
    if (!edgeMounted.has(p.kind) && !isShell(p) && !onCable.has(p.ref) && overhang(p.support,contour) > contact) fault("edge",p.ref,"extends past the board")
    for (const hole of cuts) if (penetration(p.box,hole.box) > contact) fault("hole",p.ref,"covers the "+hole.kind+" at "+hole.box.x+", "+hole.box.y)
  }
  for (const p of layout.parts) {
    if (wrongDesignator(p)) fault("designator",p.ref,p.kind)
    const drawn = drawnCase(p)
    const odd = drawn && caseFault(p.kind,drawn)
    if (odd) fault(odd.rule,p.ref,odd.detail)
    const print = printedOn(layout,source.id,p)
    if (print && "first" in print && "width" in p) {
      const wrong = markingFault(p.kind,p.width,"height" in p && p.height || p.width,print)
      if (wrong) fault("marking",p.ref,wrong)
    }
  }
  const boardPrints = printBoxes(layout.print,view)
  const texts: { print?: BoardPrint; ref: string; size: number; box: OrientedBox; under?: OrientedBox; within?: OrientedBox }[] = [
    ...boardPrints.map(({ print,text,size,box }) => ({ print,ref: text,size,box,under: module })),
    ...layout.daughter ? printBoxes(layout.daughter.print,view,layout.daughter.x,layout.daughter.y).map(({ print,text,size,box }) => ({ print,ref: text,size,box,within: module })) : [],
    ...layout.parts.flatMap(p => {
      const box = captionBox(p)
      return box ? [{ ref: p.ref+" caption",size: "label" in p && p.label?.size || 1,box }] : []
    }),
  ]
  texts.forEach((a,i) => texts.slice(i+1).forEach(b => {
    if ((!a.print || a.print !== b.print) && penetration(a.box,b.box) > -printGap) fault("print gap",a.ref,b.ref)
  }))
  const names = layout.parts.flatMap(p => p.kind === "PinHeader" ? headerNames(source,p) : [])
  const tables = layout.parts.flatMap(p => p.kind === "PinHeader" ? tableNames(source,p) : [])
  if (!layout.bare) faults.push(...edgeHeaderFaults(layout,source,[...names,...tables],boardPrints))
  names.forEach((a,i) => names.slice(i+1).forEach(b => {
    if (a.header === b.header) return
    const space = PRINTED_ADVANCE_EM*Math.max(a.size,b.size)
    if (penetration({ ...a.box,width: a.box.width+2*space },b.box) > 1e-6) fault("print gap",a.header+" "+a.text,b.header+" "+b.text)
  }))
  const posts = layout.parts.flatMap(p => p.kind === "Jumper" ? postNames(p) : [])
  for (const { header,text,size } of posts) if (size < 1) fault("text height",header+" "+text,size.toFixed(2)+" mm")
  const plugged = { ref: "the module",kind: "Module",box: module! }
  for (const { header,text,box } of [...names.map(name => withSecondLine(name,source)),...posts,...tables]) {
    const board = module && header.startsWith("core:") ? boxCorners(module) : contour
    const past = Math.max(...boxCorners(box).map(at => outsideBy(at,board)))
    if (past > -printGap && !onCable.has(header)) fault("text edge",header+" "+text,past > 0 ? "leaves the board" : `only ${(-past).toFixed(2)} mm from the edge`)
    for (const p of module && !header.startsWith("core:") ? [...all,plugged] : all) {
      const depth = p.ref === header || carries(p,{ ref: header }) ? -Infinity : penetration(box,p.box)
      if (depth > -printGap) fault("covered name",p.ref,depth > 0 ? `${header} ${text} by ${depth.toFixed(2)} mm` : `${header} ${text}, only ${(-depth).toFixed(2)} mm away`)
    }
  }
  for (const { ref,size,box,under,within } of texts) {
    if (size < 1) fault("text height",ref,size.toFixed(2)+" mm")
    if (boxCorners(box).some(at => outsideBy(at,within ? boxCorners(within) : contour) > 0)) fault("text edge",ref,"leaves the board")
    if (under && penetration(box,under) > .1) fault("covered text",ref,"hidden under the module")
    for (const hole of cuts) if (penetration(box,hole.box) > .1) fault("covered text",ref,"runs into the "+hole.kind)
    for (const p of all) {
      const depth = penetration(box,p.box)
      if (depth > .1) fault("covered text",ref,p.ref+" by "+depth.toFixed(2)+" mm")
    }
  }
  for (const p of layout.parts) for (const { text,box } of p.kind === "InstrumentCase" ? caseWords(p) : []) {
    for (const other of bodies.filter(b => b.ref !== p.ref)) {
      const depth = penetration(box,other.box)
      if (depth > .1) fault("covered text",text,other.ref+" by "+depth.toFixed(2)+" mm")
    }
  }
  const inks = [
    ...inksOf(layout.print).map(ink => ({ ...ink,under: module,within: contour })),
    ...layout.daughter ? inksOf(layout.daughter.print,layout.daughter.x,layout.daughter.y).map(ink => ({ ...ink,under: undefined,within: boxCorners(module!) })) : [],
  ]
  const rows = source.pins.map(pin => ({ x: pin.x*MM_PER_CELL,y: pin.y*MM_PER_CELL }))
  for (const print of layout.print) {
    if (print.kind === "BoardLine" && print.length < shortestLine) fault("print stub",`line at ${print.x}, ${print.y}`,print.length+" mm")
    if (print.kind === "BoardBracket" && bracketEnds(print).some(end => !rows.some(pin => Math.abs(end.vertical ? pin.y-end.at : pin.x-end.at) < contact)))
      fault("bracket ends",print.text,"does not end on a pin")
  }
  for (const { ref,print,box } of texts) {
    const kind = print?.kind === "BoardText" ? portCaptions[ref] : undefined
    const gaps = bodies.filter(p => p.kind === kind || kind && p.kind === "SlideSwitch").map(p => -penetration(box,p.box))
    if (gaps.length && Math.min(...gaps) > farthestCaption) fault("far caption",ref,Math.min(...gaps).toFixed(2)+" mm from the nearest connector or switch")
  }
  const covers = [...all,...cuts.map(hole => ({ ref: hole.kind,box: hole.box })),...module ? [{ ref: "the module",box: module }] : []]
  for (const { ref,print,pieces,under,within } of inks) {
    if (pieces.flat().some(at => outsideBy(at,within) > contact)) fault("print edge",ref,"leaves the board")
    for (const { print: owner,ref: word,box } of texts) {
      if ((owner !== print || print.kind === "BoardBracket") && inkInside(pieces,{ ...box,width: box.width+2*printGap,height: box.height+2*printGap }) > 0) fault("print gap",ref,word)
    }
    for (const other of covers.filter(c => c.box !== module || under)) {
      const depth = inkInside(pieces,other.box)
      if (depth > contact) fault("covered print",ref,other.ref+" by "+depth.toFixed(2)+" mm")
    }
  }
  return faults
}
