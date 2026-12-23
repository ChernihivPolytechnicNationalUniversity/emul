import { CENTRED } from "./text-baseline"
import { leadShare, leadStarts, rowSpan } from "@/schematic/lead-rows"
import {
  canDiameter, mountedPrint, mountedRows, mountedSize, resonatorPitch, type CrystalForm, type MountedName, type MountedProps,
} from "@/schematic/mounted-part"
import { partLayout } from "@/schematic/part-label"
import { PartLabel } from "./PartLabel"

const ink = "var(--foreground)"
const paper = "var(--background)"
const soft = "var(--secondary)"
const metal = "color-mix(in oklch, var(--foreground) 10%, var(--secondary))"
const lead = "var(--muted-foreground)"
const edge = "var(--border)"
const finishes = { Auto: undefined, Ink: ink, Silver: metal, Ivory: paper }
const darkCases = new Set<MountedName>(["ChipResistor", "FerriteBead", "ChipDiode", "Transistor", "Transformer", "ResistorArray", "Accelerometer"])
const pair = [-1, 1]

type Drawing = Parameters<typeof mountedSize>[1] & { height: number }
type Shape = {
  kind: MountedName
  part: Drawing
  marked: boolean
}

function Housing({ kind, part, marked }: Shape) {
  const { width: w, height: h, tier, color, form, pins } = part
  const length = Math.min(w, h)
  const full = tier === "full"
  const coat = finishes[color]
  const dark = darkCases.has(kind)
  const can = kind === "ElectrolyticCan"
  const fill = coat ?? (dark ? ink : can || kind === "Crystal" || kind === "ChipCapacitor" ? metal : soft)
  const indexColor = fill === ink ? metal : ink
  const box = (feature: string, x: number, y: number, a: number, b: number, radius: number, paint: string, stroke = "none") =>
    <rect key={feature + x + "/" + y} data-feature={feature} x={x*w-a*w/2} y={y*h-b*h/2} width={a*w} height={b*h}
      rx={radius*length} fill={paint} stroke={stroke} strokeWidth={1} vectorEffect="non-scaling-stroke" />
  const circle = (feature: string, radius: number, paint: string, stroke = "none") =>
    <circle data-feature={feature} cx={0} cy={0} r={radius*length} fill={paint} stroke={stroke}
      strokeWidth={1} vectorEffect="non-scaling-stroke" />
  const canRadius = canDiameter(w) / (2 * w)
  if (tier === "silhouette") {
    const tint = coat === metal || coat === paper ? lead : coat ?? (dark ? ink : lead)
    return can ? circle("case", canRadius, tint) : box("case", 0, 0, 1, 1, .07, tint)
  }
  if (can) {
    return <>
      {full && box("base", 0, 0, 1, 1, .15, metal, edge)}
      {full ? circle("case", canRadius, coat ?? soft, edge) : circle("case", canRadius, fill)}
      {box("band", -.32, 0, .105, .47, .03, lead)}
    </>
  }
  if (pins) {
    const bare = kind === "Accelerometer"
    const rows = mountedRows(kind, w, h, pins)
    const dotted = kind !== "ResistorArray" && pins > 3
    const index = dotted && <circle data-feature="index" cx={(bare ? -.29 : .29)*w} cy={-.29*h} r={.033*length} fill={indexColor} />
    if (kind === "Transformer" && !part.resolveLeads) {
      const inset = .218 * length / h
      return <>
        {pair.map(side => box("bank", 0, side*(.5-inset/4), rowSpan(rows[0])/w, inset/2, .024, metal))}
        {box("case", 0, 0, 1, 1-inset, .06, fill)}
        {full && index}
      </>
    }
    const rim = .08 * length
    if (!full) return <>
      {box("base", 0, 0, 1, 1, .05, metal)}
      {bare ? box("case", 0, 0, 1-rim/w, 1-rim/h, .04, fill) : box("case", 0, 0, .98, .8, .04, fill)}
    </>
    return <>
      {rows.map(row => <g key={row.angle} transform={`rotate(${row.angle})`}>
        {leadStarts(row).map((x, i) =>
          <rect key={i} data-feature="lead" x={x} y={-row.edge} width={leadShare*row.grid}
            height={length*(bare ? .045 : .122)} rx={length*.012} fill={lead} />)}
      </g>)}
      {bare ? box("case", 0, 0, 1-rim/w, 1-rim/h, .055, fill, edge) : box("case", 0, 0, 1, 1-.234*length/h, .055, fill, edge)}
      {index}
    </>
  }
  if (form === "Metal on base") return <>
    {full && pair.map(side => box("terminal", side*.469, 0, .062, .149, .018, lead))}
    {box("base", 0, 0, .877, 1, .06, ink)}
    {box("case", 0, 0, .838, .99, .46, coat ?? metal, edge)}
    {box("seam", 0, 0, .704, .713, .46, "none", lead)}
  </>
  if (form === "Ceramic") {
    const pitch = resonatorPitch(w, h) / w
    return <>
      {box("base", 0, 0, 1, 1, .08, soft, edge)}
      {full && pair.flatMap(side => [-1, 0, 1].map(place => box("terminal", place*pitch, side*.45, .32*pitch, .1, .018, lead)))}
      {box("case", 0, 0, .92, .8, .11, coat ?? metal, lead)}
    </>
  }
  if (form === "Cylindrical") return <>
    {box("case", 0, 0, 1, 1, .18, coat ?? metal, edge)}
    {box("seam", .416, 0, .055, .92, .01, lead)}
    {full && pair.map(side => box("terminal", .465, side*.23, .07, .16, .045, lead))}
  </>
  if (kind === "Crystal" || kind === "Inductor") {
    const radius = form === "Metal" ? .46 : .11
    return <>
      {box("case", 0, 0, 1, 1, radius, coat ?? metal, edge)}
      {kind === "Inductor" ? circle("core", .31, lead) : box("seam", 0, 0, .84, .72, radius, "none", lead)}
      {full && form !== "Metal" && pair.map(side => box("terminal", side*.424, 0, .075, .32, .018, lead))}
    </>
  }
  const banded = kind === "ChipDiode" || kind === "TantalumCapacitor" || kind === "PolarisedCapacitor"
  const band = banded && box("band", -.235, 0, .09, .94, 0, indexColor)
  if (!full) return <>
    {box("base", 0, 0, 1, 1, .03, metal)}
    {box("case", 0, 0, .63, 1, .02, fill)}
    {band}
  </>
  return <>
    {pair.map(side => box("terminal", side*.413, 0, .172, 1, .04, metal, edge))}
    {box("case", 0, 0, .68, .98, .035, kind === "ChipCapacitor" && !coat ? soft : fill, edge)}
    {band}
    {kind === "Varistor" && !marked && box("patch", 0, 0, .35, .44, .08, lead)}
    {kind === "Fuse" && !marked && box("trace", 0, 0, .56, .17, .02, lead)}
    {kind === "FerriteBead" && pair.map(side => box("ridge", .135*side, 0, .065, .94, .01, lead))}
  </>
}

function mounted(kind: MountedName, input: Parameters<typeof mountedSize>[1]) {
  const { width, height, pins } = mountedSize(kind, input)
  const { color, tier, name, angle, mirror, print: mark, label } = input
  const full = tier === "full"
  const caption = full && label ? label : undefined
  const { print } = partLayout(width, height, angle, caption)
  const stamp = full && mark ? mountedPrint(kind, width, height, mirror, mark) : null
  const inverse = color === "Ink" || color === "Auto" && darkCases.has(kind)
  return <>
    <g data-mounted-part={kind} data-tier={tier} data-pins={pins} data-form={input.form}
      role="img" aria-label={name?.trim() || kind} transform={`rotate(${angle})`}>
      <g transform={`scale(${mirror ? -1 : 1} 1)`}>
        <Housing kind={kind} part={{ ...input, height, pins }} marked={!!stamp} />
      </g>
      {stamp && <g transform={`translate(${stamp.x} ${stamp.y}) rotate(${stamp.angle})`}>
        {stamp.lines.map((line, i) => <text key={i} data-feature="print" y={(i-(stamp.lines.length-1)/2)*stamp.size*1.14}
          className={inverse ? "font-mono mono inverse" : "font-mono mono"} fontSize={stamp.size}
          textAnchor="middle" dy={CENTRED} fill={inverse ? paper : ink}>{line}</text>)}
      </g>}
    </g>
    <PartLabel print={print} />
  </>
}

export function ChipResistor(props: MountedProps) {
  return mounted("ChipResistor", props)
}

export function ChipCapacitor(props: MountedProps) {
  return mounted("ChipCapacitor", props)
}

export function PolarisedCapacitor(props: MountedProps) {
  return mounted("PolarisedCapacitor", props)
}

export function TantalumCapacitor(props: MountedProps) {
  return mounted("TantalumCapacitor", props)
}

export function ElectrolyticCan(props: Omit<MountedProps, "height">) {
  return mounted("ElectrolyticCan", props)
}

export function ResistorArray(props: MountedProps & { pins: 4 | 8 }) {
  return mounted("ResistorArray", props)
}

export function FerriteBead(props: MountedProps) {
  return mounted("FerriteBead", props)
}

export function Inductor(props: MountedProps) {
  return mounted("Inductor", props)
}

export function Transformer(props: MountedProps & { pins?: 16; resolveLeads?: boolean }) {
  return mounted("Transformer", props)
}

export function Fuse(props: MountedProps) {
  return mounted("Fuse", props)
}

export function EsdSuppressor(props: MountedProps) {
  return mounted("EsdSuppressor", props)
}

export function Varistor(props: MountedProps) {
  return mounted("Varistor", props)
}

export function ChipDiode(props: MountedProps) {
  return mounted("ChipDiode", props)
}

export function Transistor(props: MountedProps & { pins: 3 | 6 }) {
  return mounted("Transistor", props)
}

export function Accelerometer(props: MountedProps) {
  return mounted("Accelerometer", props)
}

export function Crystal(props: MountedProps & { form: CrystalForm }) {
  return mounted("Crystal", props)
}
