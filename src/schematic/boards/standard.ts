import { boxCorners, inkInside, overhang, outsideBy, penetration, type OrientedBox, type Point } from "@/schematic/oriented-box"
import { outlinePieces, outlinePoints } from "@/schematic/outline-points"
import { partLayout } from "@/schematic/part-label"
import { caseFault, markingFault, type DrawnCase } from "@/schematic/part-standard"
import { buttonPackages } from "@/schematic/push-button"
import type { ComponentDef } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { MODULE_MM } from "./core-module"
import { partBody } from "./focus"
import { placementLabel, type BoardLayout, type Placement, type Reservation } from "./layout"
import { boardMarks, type BoardPrint } from "./printing"
import { workingProfile } from "./profile"
import { reservationArt } from "./reservations"

export type StandardRule = "overlap" | "edge" | "hole" | "angle" | "designator" | "case" | "housing" | "leads" | "marking" | "text height" | "covered text" | "text edge" | "covered print" | "print edge" | "print gap" | "print stub" | "bracket ends" | "far caption"
export type StandardFault = { rule: StandardRule; ref: string; detail: string }

const contact = .05
const printGap = .15
const shortestLine = 1
const farthestCaption = 1.5
const portCaptions: Record<string,Placement["kind"]> = { USB: "UsbConnector","USB PWR": "UsbConnector",DC: "DcConnector" }
const capHeight = .75
const descent = .2
const hanging = /[_gjpqy,;()[\]{}|@Q]/
const edgeMounted = new Set(["UsbConnector","DcConnector","TemporaryRibbon","Soon"])
const designators: Partial<Record<Placement["kind"],RegExp>> = {
  ChipResistor: /^(?:R|H|SB|JMP)\d+$/, ZeroOhmLink: /^(?:R|H|SB|D)\d+$/, ZeroOhmSelector: /^(?:R|H|SB|JP)\d+$/, ResistorArray: /^(?:RN|RP|R|RR)\d+[A-Z]?$/,
  ChipCapacitor: /^C[A-Z]?\d+$/, PolarisedCapacitor: /^P?C[A-Z]?\d+$/, TantalumCapacitor: /^P?C[A-Z]?\d+$/, ElectrolyticCan: /^P?C[A-Z]?\d+$/,
  FerriteBead: /^(?:FB|L)\d+$/, Inductor: /^L\d+$/, Transformer: /^(?:T|U)\d+$/, Fuse: /^F\d+$/, EsdSuppressor: /^(?:D|ESD|U)\d+$/,
  Varistor: /^(?:RV|Z)\d+$/, ChipDiode: /^(?:D|CR)\d+$/, Transistor: /^(?:Q|T)\d+$/, Crystal: /^(?:Y|X|Q)\d+$/, Accelerometer: /^U\d+$/,
}

function drawnCase(p: Placement): DrawnCase | undefined {
  if (p.kind === "PushButton") {
    const { width,height,leads } = buttonPackages[p.package]
    return { width,height,pins: leads }
  }
  if ("width" in p) return { ...p,height: p.height || p.width }
}

function reservedBoxes(model: string, area: Reservation): OrientedBox[] {
  const turn = (area.angle ?? 0)*Math.PI/180
  return reservationArt(model,area.ref).shapes.map(({ x1,y1,x2,y2 }) => {
    const x = ((x1+x2)/200-.5)*area.width, y = ((y1+y2)/200-.5)*area.height
    return { x: area.x+x*Math.cos(turn)-y*Math.sin(turn), y: area.y+x*Math.sin(turn)+y*Math.cos(turn),
      width: Math.abs(x2-x1)*area.width/100, height: Math.abs(y2-y1)*area.height/100, angle: area.angle ?? 0 }
  })
}

function inkBox(text: string, size: number, centre: Point, angle = 0): OrientedBox {
  const drop = hanging.test(text) ? descent*size : 0
  const turn = angle*Math.PI/180
  return { x: centre.x-drop/2*Math.sin(turn),y: centre.y+drop/2*Math.cos(turn),width: text.length*.6*size,height: capHeight*size+drop,angle }
}

export function captionBox(p: Placement): OrientedBox | undefined {
  if (!("label" in p) || !p.label) return
  const body = partBody(p)
  const { print } = partLayout(body.width,body.height,body.angle,placementLabel(p))
  if (!print) return
  return inkBox(print.text,print.size,{ x: p.x+print.x,y: p.y+print.y },print.angle)
}

function printBoxes(prints: readonly BoardPrint[], dx = 0, dy = 0) {
  return boardMarks(prints).flatMap((mark,i) => (mark.texts ?? []).map(text => {
    const scale = mark.scale ?? 1, angle = (mark.angle ?? 0)*Math.PI/180
    const width = text.text.length*.6*text.size*scale
    const shift = text.anchor === "start" ? width/2 : text.anchor === "end" ? -width/2 : 0
    const x = text.x*scale+shift, y = text.y*scale
    return { print: prints[i],text: text.text,size: text.size*scale,box: inkBox(text.text,text.size*scale,{
      x: dx+mark.x+x*Math.cos(angle)-y*Math.sin(angle),y: dy+mark.y+x*Math.sin(angle)+y*Math.cos(angle),
    },mark.angle) }
  }))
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
    const scale = mark.scale ?? 1, angle = (mark.angle ?? 0)*Math.PI/180
    const placed = ({ x,y }: Point) => ({
      x: dx+mark.x+(x*Math.cos(angle)-y*Math.sin(angle))*scale,y: dy+mark.y+(x*Math.sin(angle)+y*Math.cos(angle))*scale,
    })
    const name = "logo" in print ? print.logo : "legend" in print ? print.legend : "text" in print ? print.text : "line"
    return [{ ref: `${name} at ${print.x}, ${print.y}`,print,pieces: outlinePieces(mark.path).map(piece => piece.map(placed)) }]
  })
}

export function boardFaults(layout: BoardLayout, source: ComponentDef): StandardFault[] {
  const faults: StandardFault[] = []
  const fault = (rule: StandardRule, ref: string, detail: string) => faults.push({ rule,ref,detail })
  const bodies = layout.parts.map(p => ({ ref: p.ref, kind: p.kind as string, box: partBody(p,source) }))
  const areas = layout.soon.flatMap(area => reservedBoxes(source.id,area).map(box => ({ ref: area.ref,kind: "Soon",box })))
  const all = [...bodies,...areas]
  all.forEach((a,i) => all.slice(i+1).forEach(b => {
    const depth = a.ref === b.ref ? 0 : penetration(a.box,b.box)
    if (depth > contact) fault("overlap",a.ref,b.ref+" by "+depth.toFixed(2)+" mm")
  }))
  const { openings,outline } = workingProfile(layout)
  const contour = outlinePoints(outline)
  const cuts = openings.map(hole => ({ kind: hole.kind,box: { x: hole.x,y: hole.y,width: hole.length,height: hole.size,angle: hole.angle } }))
  const module = layout.daughter && { x: layout.daughter.x+MODULE_MM.w/2,y: layout.daughter.y+MODULE_MM.h/2,width: MODULE_MM.w,height: MODULE_MM.h,angle: 0 }
  for (const p of all) {
    if (!edgeMounted.has(p.kind) && overhang(p.box,contour) > contact) fault("edge",p.ref,"extends past the board")
    for (const hole of cuts) if (penetration(p.box,hole.box) > contact) fault("hole",p.ref,"covers the "+hole.kind+" at "+hole.box.x+", "+hole.box.y)
  }
  for (const p of layout.parts) {
    if ((p.angle ?? 0) % 45) fault("angle",p.ref,String(p.angle))
    const name = p.ref.split(/[:.]/).at(-1)!
    if (designators[p.kind]?.test(name) === false) fault("designator",p.ref,p.kind)
    const drawn = drawnCase(p)
    const odd = drawn && caseFault(p.kind,drawn)
    if (odd) fault(odd.rule,p.ref,odd.detail)
    if ("print" in p && p.print && "first" in p.print && "width" in p) {
      const wrong = markingFault(p.kind,p.width,"height" in p && p.height || p.width,p.print)
      if (wrong) fault("marking",p.ref,wrong)
    }
  }
  const texts: { print?: BoardPrint; ref: string; size: number; box: OrientedBox; under?: OrientedBox; within?: OrientedBox }[] = [
    ...printBoxes(layout.print).map(({ print,text,size,box }) => ({ print,ref: text,size,box,under: module })),
    ...layout.daughter ? printBoxes(layout.daughter.print,layout.daughter.x,layout.daughter.y).map(({ print,text,size,box }) => ({ print,ref: text,size,box,within: module })) : [],
    ...layout.parts.flatMap(p => {
      const box = captionBox(p)
      return box ? [{ ref: p.ref+" caption",size: "label" in p && p.label?.size || 1,box }] : []
    }),
  ]
  texts.forEach((a,i) => texts.slice(i+1).forEach(b => {
    if ((!a.print || a.print !== b.print) && penetration(a.box,b.box) > -printGap) fault("print gap",a.ref,b.ref)
  }))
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
      if (owner !== print && inkInside(pieces,{ ...box,width: box.width+2*printGap,height: box.height+2*printGap }) > 0) fault("print gap",ref,word)
    }
    for (const other of covers.filter(c => c.box !== module || under)) {
      const depth = inkInside(pieces,other.box)
      if (depth > contact) fault("covered print",ref,other.ref+" by "+depth.toFixed(2)+" mm")
    }
  }
  return faults
}
