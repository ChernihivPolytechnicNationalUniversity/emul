import { Artwork, type TextStyle } from "@/schematic/pcb-art"
import { PRINTED_HALF_HEIGHT_EM } from "@/schematic/printed-text"
import { MM_PER_CELL as pitch } from "@/schematic/usb-connectors"

const connector = { left: -16.08, right: 13.62, top: -10.83, bottom: -4.83 }
const tail = { left: -10*pitch, right: 10*pitch, bottom: pitch/2+2.3 }
const corner = .3*pitch
const ends = { size: .4, mono: true } satisfies TextStyle
const line = { size: .3, mono: true } satisfies TextStyle
const nameGap = 1.3

export const ribbonBounds = { left: tail.left, right: tail.right, top: connector.top, bottom: tail.bottom }

const at = (x: number, y: number) => new Artwork({ originX: x*pitch, originY: y*pitch, cellsPerMm: 1/pitch })

export function ribbonOutline(x: number, y: number) {
  const outline = [
    [connector.left,connector.top],[connector.right,connector.top],[connector.right,connector.bottom],[tail.right,connector.bottom],
    [tail.right,tail.bottom],[tail.left,tail.bottom],[tail.left,connector.bottom],[connector.left,connector.bottom],
  ].map(([x,y]) => ({ x,y }))
  return at(x,y).polygon("connector",outline,corner).shapes().find(s => s.type === "art")!
}

export function ribbonNames(x: number, y: number, rows: readonly (readonly string[])[]) {
  const marks = at(x,y)
  marks.text("1",-12.58,-7.83,ends).text("40",10.02,-7.83,ends)
  const lines = at(x,y)
  rows.forEach((names,row) => names.forEach((name,i) => {
    const away = row ? 1 : -1
    const along = (i-(names.length-1)/2)*pitch
    const across = away*(pitch/2+nameGap)
    lines.text(name,along,across,{ ...line, growsFrom: { x: along, y: across-away*PRINTED_HALF_HEIGHT_EM*line.size*pitch } })
  }))
  const texts = (art: Artwork) => art.shapes().filter(s => s.type === "text")
  return { marks: texts(marks), lines: texts(lines) }
}
