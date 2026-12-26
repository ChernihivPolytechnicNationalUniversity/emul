import { memo, useMemo } from "react"
import { boardMarks } from "@/schematic/boards/printing"
import { PCB } from "@/components/field/PCB"
import { PinHeader } from "@/components/field/PinHeader"
import { contactPitch, padsOpacity } from "./board-scale"
import { MODULE_COLUMNS, MODULE_MM } from "@/schematic/boards/core-module"
import { pcb, roundedBox } from "@/schematic/pcb"
import { orientHeader, type Header, type HeaderRotation } from "@/schematic/pin-header"
import { coreBoot, type Daughter } from "@/schematic/boards/layout"

const { w,h } = MODULE_MM
const core = pcb(w,h,[],roundedBox(w,h,.6))

function strip(ref: string, names: string[]): Header {
  return {
    name: ref, orientation: "Vertical", layout: "individual", pitchMm: contactPitch,
    rows: names.map((column,i) => column.split(" ").map((label,j) => ({
      id: ref+"-"+(ref === "P17" ? 1+2*j+i : 80-2*j-i), label, kind: label === "BOOT0" ? "key" : "node",
    }))),
  }
}

const left = strip("P17",[MODULE_COLUMNS.leftOuter,MODULE_COLUMNS.leftInner])
const bootRow = left.rows[0].findIndex(pin => pin.label === "BOOT0")
const mates = [
  { x:coreBoot.x+contactPitch/2, y:coreBoot.y+((left.rows[0].length-1)/2-bootRow)*contactPitch, header:left },
  { x:51.7, y:42.21, header:strip("P16",[MODULE_COLUMNS.rightInner,MODULE_COLUMNS.rightOuter]) },
]

type Props = { full?: boolean; mount: Daughter; px: number; step: number; rotation: HeaderRotation; mirror?: boolean }

export const DaughterBoard = memo(function DaughterBoard({ full,mount,px,step,rotation,mirror }: Props) {
  const plate = useMemo(() => <g transform={`scale(${1/step})`}>
    <PCB full={full} profile={core} printing={boardMarks(mount.print)} name={mount.profile} pxPerMm={step} turn={rotation} mirror={mirror} />
  </g>,[mount,step,rotation,mirror,full])
  const pads = useMemo(() => mates.map(({ x,y,header }) => <g key={header.name} data-mate={header.name} aria-hidden="true"
    transform={`translate(${mirror ? w-x : x} ${y}) rotate(${-rotation})`}>
    <PinHeader centered visualPads caption="" grid={contactPitch} header={orientHeader(header,rotation,mirror)} placement="Printed" />
  </g>),[rotation,mirror])
  return <g data-daughter={mount.profile} pointerEvents="none" transform={`translate(${mount.x} ${mount.y})`}>
    {plate}
    <g opacity={full ? 1 : padsOpacity(px)} data-mating="">{pads}</g>
  </g>
})
