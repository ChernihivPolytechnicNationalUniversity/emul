import { open746ic } from "@/schematic/components/open746i-c"
import { ffc, FFC_PINS, FRAME, PITCH } from "@/schematic/components/open746i-c-art"
import { Artwork } from "@/schematic/pcb-art"
import { blocksOf } from "@/schematic/printed-text"

const pins = open746ic.pins.filter(p => p.connector === "P15")
const row = (y: number) => pins.filter(p => p.y === y).toSorted((a,b) => a.x-b.x).map(p => p.label)
const rowA = row(FFC_PINS.rowA)
const rowB = row(FFC_PINS.rowB)
const art = new Artwork(FRAME)
ffc(art,{ rowA, rowB })
const shapes = art.shapes()
const body = shapes.find(s => s.type === "art")!
const print = shapes.filter(s => s.type === "text")
const { box } = blocksOf(shapes)[0]
const x = FFC_PINS.x + (rowA.length-1)/2
const y = (FFC_PINS.rowA+FFC_PINS.rowB)/2

export const ribbon = {
  body, pins, x, y, marks: print.filter(s => !s.growsFrom), lines: print.filter(s => s.growsFrom),
}

export const ribbonBounds = {
  left: (box.x-x)*PITCH, right: (box.x+box.w-x)*PITCH,
  top: (box.y-y)*PITCH, bottom: (box.y+box.h-y)*PITCH,
}
