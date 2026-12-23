import { boxCorners, overhang, outsideBy, penetration, type OrientedBox } from "@/schematic/oriented-box"
import { outlinePoints } from "@/schematic/outline-points"
import { rotatedSize, partLayout } from "@/schematic/part-label"
import { arrayFault, leadFault, markingFault, nearestCase } from "@/schematic/part-standard"
import type { MountedName } from "@/schematic/mounted-part"
import type { ComponentDef } from "@/schematic/types"
import { MODULE_MM } from "./core-module"
import { partBody } from "./focus"
import { mountedNames, placementLabel, type BoardLayout, type Placement, type Reservation } from "./layout"
import { boardMarks, type BoardPrint } from "./printing"
import { workingProfile } from "./profile"
import { reservationArt } from "./reservations"

export type StandardRule = "overlap" | "edge" | "hole" | "angle" | "designator" | "case" | "leads" | "marking" | "text height" | "covered text" | "text edge"
export type StandardFault = { rule: StandardRule; ref: string; detail: string }

const contact = .05
const edgeMounted = new Set(["UsbConnector","DcConnector","TemporaryRibbon","Soon"])
const designators: Partial<Record<Placement["kind"],RegExp>> = {
  ChipResistor: /^(?:R|H|SB|JMP)\d+$/, ZeroOhmLink: /^(?:R|H|SB|D)\d+$/, ZeroOhmSelector: /^(?:R|H|SB|JP)\d+$/, ResistorArray: /^(?:RN|RP|R|RR)\d+[A-Z]?$/,
  ChipCapacitor: /^C[A-Z]?\d+$/, PolarisedCapacitor: /^P?C[A-Z]?\d+$/, TantalumCapacitor: /^P?C[A-Z]?\d+$/, ElectrolyticCan: /^P?C[A-Z]?\d+$/,
  FerriteBead: /^(?:FB|L)\d+$/, Inductor: /^L\d+$/, Transformer: /^(?:T|U)\d+$/, Fuse: /^F\d+$/, EsdSuppressor: /^(?:D|ESD|U)\d+$/,
  Varistor: /^(?:RV|Z)\d+$/, ChipDiode: /^(?:D|CR)\d+$/, Transistor: /^(?:Q|T)\d+$/, Crystal: /^(?:Y|X|Q)\d+$/, Accelerometer: /^U\d+$/,
}

function reservedBoxes(model: string, area: Reservation): OrientedBox[] {
  const turn = (area.angle ?? 0)*Math.PI/180
  return reservationArt(model,area.ref).shapes.map(({ x1,y1,x2,y2 }) => {
    const x = ((x1+x2)/200-.5)*area.width, y = ((y1+y2)/200-.5)*area.height
    return { x: area.x+x*Math.cos(turn)-y*Math.sin(turn), y: area.y+x*Math.sin(turn)+y*Math.cos(turn),
      width: Math.abs(x2-x1)*area.width/100, height: Math.abs(y2-y1)*area.height/100, angle: area.angle ?? 0 }
  })
}

export function captionBox(p: Placement): OrientedBox | undefined {
  if (!("label" in p) || !p.label) return
  const body = partBody(p)
  const { print } = partLayout(body.width,body.height,body.angle,placementLabel(p))
  if (!print) return
  return { x: p.x+print.x, y: p.y+print.y, ...rotatedSize(print.text.length*.6*print.size,.75*print.size,print.angle), angle: 0 }
}

function printBoxes(prints: readonly BoardPrint[], dx = 0, dy = 0) {
  return boardMarks(prints).flatMap(mark => (mark.texts ?? []).map(text => {
    const scale = mark.scale ?? 1, angle = (mark.angle ?? 0)*Math.PI/180
    const width = text.text.length*.6*text.size*scale
    const shift = text.anchor === "start" ? width/2 : text.anchor === "end" ? -width/2 : 0
    const x = text.x*scale+shift, y = text.y*scale
    return { text: text.text, size: text.size*scale, box: {
      x: dx+mark.x+x*Math.cos(angle)-y*Math.sin(angle), y: dy+mark.y+x*Math.sin(angle)+y*Math.cos(angle),
      width, height: .75*text.size*scale, angle: mark.angle ?? 0,
    } }
  }))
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
    if (mountedNames.includes(p.kind) && "width" in p) {
      const height = "height" in p && p.height || p.width
      const size = nearestCase(p.kind as MountedName,p.width,height)
      if (size && !size.standard) fault("case",p.ref,`${p.kind} ${p.width} × ${height}, nearest ${size.name}`)
    }
    if (p.kind === "ResistorArray") {
      const terminals = arrayFault(p.width,p.height!,p.pins!)
      if (terminals) fault("leads",p.ref,terminals)
    }
    if (p.kind === "IcPackage") {
      const leads = leadFault(p)
      if (leads) fault("leads",p.ref,leads)
    }
    if ("print" in p && p.print && "first" in p.print && "width" in p) {
      const wrong = markingFault(p.kind,p.width,"height" in p && p.height || p.width,p.print)
      if (wrong) fault("marking",p.ref,wrong)
    }
  }
  const texts: { ref: string; size: number; box: OrientedBox; under?: OrientedBox; within?: OrientedBox }[] = [
    ...printBoxes(layout.print).map(({ text,size,box }) => ({ ref: text,size,box,under: module })),
    ...layout.daughter ? printBoxes(layout.daughter.print,layout.daughter.x,layout.daughter.y).map(({ text,size,box }) => ({ ref: text,size,box,within: module })) : [],
    ...layout.parts.flatMap(p => {
      const box = captionBox(p)
      return box ? [{ ref: p.ref+" caption",size: "label" in p && p.label?.size || 1,box }] : []
    }),
  ]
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
  return faults
}
