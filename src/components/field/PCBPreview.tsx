import { useRef, useState } from "react"
import { useElementSize } from "@/hooks/use-element-size"
import { open746ic } from "@/schematic/components/open746i-c"
import { FRAME, PITCH } from "@/schematic/components/open746i-c-art"
import { GRID } from "@/schematic/grid"
import { cut, openingKinds, pcb, roundedBox, type OpeningKind, type PcbProfile } from "@/schematic/pcb"
import { partBox } from "@/schematic/printed-text"
import { dotGridPosition, dotGridStyle } from "./dot-grid"
import { IcSymbol } from "./IcSymbol"
import { PCB } from "./PCB"
import { boardProfiles, sample, sampleBoard, sampleShapes } from "./pcb-examples"

const components = {
  ...open746ic,
  body: open746ic.body.filter(s => !("fill" in s && s.fill === "board")),
}

const overhang = Math.max(2, ...components.parts.map(part => -(partBox(part)?.y ?? 0))) * PITCH
const bottom = (components.height + 2) * PITCH - boardProfiles["Open746I-C"].height

function Grid({ profile, px, selected, populated, available = 0, onSelectionChange }: {
  profile: PcbProfile
  px: number
  selected: boolean
  populated?: boolean
  available?: number
  onSelectionChange?: (active: boolean) => void
}) {
  const dots = dotGridStyle(PITCH, px)
  const width = Math.max(available, profile.width * px + 24 + (populated ? 4 * PITCH * px : 0))
  const height = profile.height * px + 24 + (populated ? (overhang + bottom) * px : 0)
  const left = (width - profile.width * px) / 2
  const top = 12 + (populated ? overhang * px : 0)
  return <div className="relative mx-auto grid shrink-0 justify-items-center bg-background"
    style={{ width, height, paddingTop: top, backgroundImage: dots.backgroundImage, backgroundSize: dots.backgroundSize, backgroundPosition: dotGridPosition(dots, left, top) }}>
    <PCB profile={profile} pxPerMm={px} selected={selected} onSelectionChange={onSelectionChange} />
    {populated && <div inert className="pointer-events-none absolute [&>div]:bg-transparent [&>div]:bg-none!"
      style={{ left: left - (2 * PITCH + FRAME.originX) * px, top: top - (2 * PITCH + FRAME.originY) * px }}>
      <IcSymbol definition={components} zoom={PITCH * px / GRID} />
    </div>}
  </div>
}

export function PCBPreview() {
  const [board, choose] = useState<keyof typeof boardProfiles>("Open746I-C")
  const [selected, select] = useState(false)
  const profile = boardProfiles[board]
  const populated = board === "Open746I-C"
  const host = useRef<HTMLDivElement>(null)
  const { width } = useElementSize(host)
  const fit = Math.min((width - 28) / (profile.width + (populated ? 4 * PITCH : 0)), 522 / (profile.height + (populated ? overhang + bottom : 0)))
  const px = Math.max(.1, fit)
  return <div className="mx-auto max-w-5xl text-sm">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
      <select aria-label="PCB profile" className="h-8 rounded-md border bg-background px-2 text-foreground"
        value={board} onChange={event => {
          choose(event.target.value as keyof typeof boardProfiles)
          select(false)
        }}>
        {Object.keys(boardProfiles).map(name => <option key={name}>{name}</option>)}
      </select>
      <output className="flex flex-wrap gap-4 font-mono text-xs">
        <span>{profile.width} × {profile.height} mm</span>
        <span>{profile.openings.length} {profile.openings.length === 1 ? "opening" : "openings"}</span>
        <span>{Math.round(px * PITCH / GRID * 100)}%</span>
      </output>
    </div>
    <div ref={host} className="max-h-[35rem] overflow-auto" role="region" aria-label="PCB preview" tabIndex={0}>
      {width > 0 && <Grid profile={profile} selected={selected} px={px} populated={populated} available={width} onSelectionChange={select} />}
    </div>
  </div>
}

function Specimen({ label, profile, selected = false, px }: {
  label: string
  profile: PcbProfile
  selected?: boolean
  px: number
}) {
  return <figure className="m-0 flex max-w-full flex-col items-center gap-2">
    <Grid profile={profile} px={px} selected={selected} />
    <figcaption className="text-center text-xs text-foreground">{label}</figcaption>
  </figure>
}

export function ProfileSamples() {
  return <div className="flex flex-wrap justify-center gap-x-3 gap-y-6">
    {sampleShapes.map(shape => <Specimen key={shape} label={shape} px={2} selected profile={sampleBoard({ ...sample, shape, kind: "Mount" })} />)}
  </div>
}

function coupon(kind: OpeningKind) {
  const openings = kind === "Breakaway"
    ? Array.from({ length: 7 }, (_, i) => cut(kind, 4 + i * 1.5, 5, .8))
    : kind === "Castellation" ? [3, 6.5, 10, 13.5].map(x => cut(kind, x, 0, 1.8))
    : kind === "Edge slot" ? [cut(kind, 2, 5, 2, { length: 8 })]
    : [cut(kind, 8.5, 5, kind === "Via" ? .8 : 2.6, { angle: kind === "Plated slot" ? -30 : 0 })]
  return pcb(17, 10, openings, roundedBox(17, 10, .8))
}

export function OpeningSamples() {
  return <div className="flex flex-wrap justify-center gap-x-2 gap-y-5">
    {openingKinds.map(kind => <Specimen key={kind} label={kind} profile={coupon(kind)} px={6.7} />)}
  </div>
}

const sections = [
  ["Through bore", "M0 5H39V30H0Z"],
  ["Countersink", "M0 5H27L39 17V30H0Z"],
  ["Counterbore", "M0 5H27V17H39V30H0Z"],
  ["Blind via", "M0 5H39V19H50V30H0Z"],
  ["Tented via", "M0 5H50V8H39V30H0Z"],
] as const

export function DrillSections() {
  return <div className="flex flex-wrap justify-center gap-5">
    {sections.map(([label, path]) => <figure key={label} className="m-0 text-center text-xs">
      <svg width="128" height="52" viewBox="-2 0 104 36" aria-label={label + " section"} role="img">
        <path d={path} fill="var(--secondary)" stroke="var(--muted-foreground)" />
        <path d={path} transform="translate(100 0) scale(-1 1)" fill="var(--secondary)" stroke="var(--muted-foreground)" />
        {label === "Tented via" && <rect y="4" width="100" height="4" fill="var(--muted-foreground)" />}
      </svg>
      <figcaption>{label}</figcaption>
    </figure>)}
  </div>
}

export function ZoomSamples() {
  const holes = [cut("Mount", 4, 5, 3.2), cut("Via", 10, 5, .8), cut("Plated slot", 16, 5, 1.4)]
  const strip = pcb(20, 10, holes, roundedBox(20, 10, 1))
  return <div className="flex flex-wrap items-end justify-center gap-4">
    {[10, 25, 50, 100, 150].map(zoom => <Specimen key={zoom} label={zoom + "%"} profile={strip} px={GRID * zoom / 100 / PITCH} />)}
  </div>
}
