import { boxCorners, boxOutline, turnedBy, type OrientedBox, type Point } from "@/schematic/oriented-box"
import { outlinePoints } from "@/schematic/outline-points"
import { rotatedSize } from "@/schematic/part-label"
import type { BodyShape, ComponentDef } from "@/schematic/types"
import { MODULE_MM } from "./core-module"
import { partBoxes } from "./focus"
import { cells, frameOrigin, populatedLayout, type BoardLayout, type Placement, type Reservation } from "./layout"
import { cornerOf, ringOf, workingProfile } from "./profile"
import { reservationArt } from "./reservations"
import { ribbonOutline } from "./ribbon-shape"

const drawnByTheirPart = new Set<Placement["kind"]>(["Pin","SmdLed","UsbConnector","DcConnector","EthernetConnector"])

const polygon = (points: readonly Point[], from: Point) => "M"+points.map(p => cells(p.x-from.x)+" "+cells(p.y-from.y)).join("L")+"Z"

const box = (x: number, y: number, w: number, h: number, from: Point) => ({ type: "rect" as const, x: cells(x-from.x), y: cells(y-from.y), w: cells(w), h: cells(h) })

function plate(layout: BoardLayout, from: Point): BodyShape {
  const corner = cornerOf(layout)
  if (corner !== undefined) return { ...box(0,0,layout.width,layout.height,from), rx: cells(corner), fill: "board" }
  const profile = workingProfile(layout)
  const ring = ringOf(profile)
  const hole = ring ? polygon(boxOutline({ x: ring.x,y: ring.y,width: ring.hole,height: ring.hole,angle: 0,round: true }).toReversed(),from) : ""
  return { type: "art", d: polygon(outlinePoints(profile.outline),from)+hole, fill: "board" }
}

function reserved(model: string, area: Reservation, from: Point): BodyShape {
  const angle = area.angle ?? 0
  const at = turnedBy(angle,area)
  const { width: w, height: h } = rotatedSize(area.width,area.height,angle)
  const body = reservationArt(model,area.ref).shapes.map(({ color,x1,y1,x2,y2 }): BodyShape => {
    const part: OrientedBox = {
      ...at({ x: ((x1+x2)/200-.5)*area.width,y: ((y1+y2)/200-.5)*area.height }),
      width: Math.abs(x2-x1)*area.width/100, height: Math.abs(y2-y1)*area.height/100, angle,
    }
    return { type: "art", d: polygon(boxCorners(part),from), fill: color === "Black" || color === "Dark grey" ? "chip" : "connector" }
  })
  return { ...box(area.x-w/2,area.y-h/2,w,h,from), type: "soon", label: area.name, body }
}

export function boardSilhouette(layout: BoardLayout, source: ComponentDef): BodyShape[] {
  const { daughter } = layout
  const from = frameOrigin(layout)
  const housings = { connector: "", chip: "" }
  for (const p of populatedLayout(layout,source.id).parts) {
    if (p.kind === "TemporaryRibbon") housings.connector += ribbonOutline(cells(p.x-from.x),cells(p.y-from.y)).d
    else if (!drawnByTheirPart.has(p.kind)) housings[p.kind === "IcPackage" ? "chip" : "connector"] += partBoxes(p,source).map(box => polygon(boxOutline(box),from)).join("")
  }
  return [
    ...layout.bare ? [] : [plate(layout,from)],
    ...daughter ? [{ ...box(daughter.x,daughter.y,MODULE_MM.w,MODULE_MM.h,from), rx: cells(.6), fill: "zone" } satisfies BodyShape] : [],
    ...(["connector","chip"] as const).flatMap((fill): BodyShape[] => housings[fill] ? [{ type: "art", d: housings[fill], fill }] : []),
    ...layout.soon.map(area => reserved(source.id,area,from)),
  ]
}
