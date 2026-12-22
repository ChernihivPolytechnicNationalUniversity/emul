import { useMemo } from "react"
import { corePrinting } from "./printing"
import { PCB } from "@/components/field/PCB"
import { PinHeader } from "@/components/field/PinHeader"
import { MODULE_COLUMNS, MODULE_MM } from "@/schematic/components/open746i-c-art"
import { pcb, roundedBox } from "@/schematic/pcb"
import { orientHeader, type Header, type HeaderRotation } from "@/schematic/pin-header"
import { coreBoot, type Daughter } from "./model"

const { w,h } = MODULE_MM
const core = pcb(w,h,[],roundedBox(w,h,.6))
const step = 2

function strip(ref: string, names: string[]): Header {
  return {
    name: ref, orientation: "Vertical", layout: "individual", pitchMm: step,
    rows: names.map((column,i) => column.split(" ").map((label,j) => ({
      id: ref+"-"+(ref === "P17" ? 1+2*j+i : 80-2*j-i), label, kind: label === "BOOT0" ? "key" : "node",
    }))),
  }
}

const left = strip("P17",[MODULE_COLUMNS.leftOuter,MODULE_COLUMNS.leftInner])
const bootRow = left.rows[0].findIndex(pin => pin.label === "BOOT0")
const mates = [
  { x:coreBoot.x+step/2, y:coreBoot.y+((left.rows[0].length-1)/2-bootRow)*step, header:left },
  { x:51.7, y:41.5, header:strip("P16",[MODULE_COLUMNS.rightInner,MODULE_COLUMNS.rightOuter]) },
]

export function DaughterBoard({ mount,px,rotation }: { mount: Daughter; px: number; rotation: HeaderRotation }) {
  const pads = useMemo(() => mates.map(({ x,y,header }) => <g key={header.name} data-mate={header.name} aria-hidden="true"
    transform={`translate(${x} ${y}) rotate(${-rotation})`}>
    <PinHeader centered visualPads caption="" grid={step} header={orientHeader(header,rotation)} placement="Printed" />
  </g>),[rotation])
  return <g data-daughter={mount.profile} pointerEvents="none" transform={`translate(${mount.x} ${mount.y})`}>
    <g transform={`scale(${1/px})`}>
      <PCB profile={core} printing={corePrinting()} label={mount.profile} pxPerMm={px} />
    </g>
    <g opacity={.32+.3*Math.max(0,Math.min(1,(px*step-4)/2))}>{pads}</g>
  </g>
}
