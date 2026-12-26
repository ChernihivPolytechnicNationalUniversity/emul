import { useId, useMemo } from "react"
import { mirrorMarks, uprightMarks, type SilkMark } from "@/schematic/silkscreen"
import { Silkscreen } from "./Silkscreen"
import { openingTier, platedRing, roundedBox, through, type OpeningKind, type PcbOpening, type PcbProfile } from "@/schematic/pcb"

const plated = new Set<OpeningKind>(["Plated bore", "Plated slot", "Via", "Square land", "Blind via", "Castellation"])
const metal = "color-mix(in oklch, var(--foreground) 10%, var(--secondary))"
const stroke = "non-scaling-stroke"
const selectionWidth = 3.6
const plateScale = selectionWidth / 1.4

function placement({ x, y, angle, scale }: PcbOpening) {
  return `translate(${x} ${y}) rotate(${angle}) scale(${scale})`
}

function Lip({ hole, px, full }: { full?: boolean; hole: PcbOpening; px: number }) {
  const { kind, path, size } = hole
  const tier = full ? "full" : openingTier(hole, px)
  const ring = plated.has(kind)
  const land = kind === "Square land"
  const copper = platedRing(size)
  const side = size + 2 * copper
  const ink = tier === "silhouette" ? "var(--border)" : ring ? "var(--foreground)" : "var(--muted-foreground)"
  return <g data-opening={kind} data-tier={tier} transform={placement(hole)} fill="none">
    <g opacity={.77}>
      {(kind === "Counterbore" || kind === "Countersink") && <circle r={size} vectorEffect={stroke}
        fill={kind === "Countersink" ? metal : "var(--secondary)"} stroke="var(--muted-foreground)" />}
      {!through(hole) && <path d={path} fill={kind === "Blind via" ? "var(--muted-foreground)" : "var(--card)"} />}
      {land && <path d={roundedBox(side, side, .15, -side / 2, -side / 2)} fill={metal} stroke="var(--muted-foreground)" vectorEffect={stroke} />}
      {!land && tier !== "silhouette" && (ring ? <path data-copper="" d={path} stroke="var(--muted-foreground)" strokeWidth={2 * copper / hole.scale} />
        : <path d={path} vectorEffect={stroke} stroke={metal} strokeWidth={tier === "simple" ? 2 : 5} />)}
      <path d={path} vectorEffect={stroke} stroke={ink} strokeWidth={tier === "silhouette" ? .8 : 2} strokeOpacity={kind === "Tented via" ? .25 : 1} />
    </g>
  </g>
}

function mountCutouts(drills: PcbOpening[]) {
  const paths = []
  for (const [i,hole] of drills.entries()) {
    const { x,y,size } = hole
    const r = size/2
    if (hole.kind !== "Mount" || hole.scale !== 1 || hole.path !== roundedBox(size,size,r,-r,-r)) return null
    for (let j=0; j<i; j++) {
      const other = drills[j]
      if (Math.hypot(x-other.x,y-other.y) <= r+other.size/2) return null
    }
    paths.push(roundedBox(size,size,r,x-r,y-r))
  }
  return paths.join("")
}

type PCBProps = {
  full?: boolean
  profile: PcbProfile
  printing?: readonly SilkMark[]
  contactLabels?: boolean
  pxPerMm: number
  turn?: number
  mirror?: boolean
  selected?: boolean
  name?: string
  onSelect?: (selected: boolean) => void
}

export function PCB({ full, profile, printing, contactLabels, pxPerMm, turn, mirror, selected = false, name: label = "PCB", onSelect: onSelectionChange }: PCBProps) {
  const uid = useId()
  const { width, height, outline, openings } = profile
  const pad = 8 / pxPerMm
  const shell = { d: outline, vectorEffect: stroke }
  const drills = useMemo(() => openings.filter(through),[openings])
  const mounts = useMemo(() => mountCutouts(drills),[drills])
  const marks = useMemo(() => {
    const upright = printing && uprightMarks(printing,turn,mirror)
    return upright && mirror ? mirrorMarks(upright,width) : upright
  },[printing,turn,mirror,width])
  const flip = mirror ? `matrix(-1 0 0 1 ${width} 0)` : undefined
  const cuts = `url(#${uid}-cuts)`
  return <svg data-pcb="" data-selected={selected} viewBox={`0 0 ${width} ${height}`} width={width * pxPerMm} height={height * pxPerMm}
    className="block overflow-visible" role={onSelectionChange ? "group" : "img"} aria-label={label} strokeLinejoin="round" strokeLinecap="round">
    <defs>
      <clipPath id={uid + "-edge"}><path d={outline} /></clipPath>
      {mounts && <clipPath id={uid + "-cuts"}>
        <path clipRule="evenodd" d={roundedBox(width+2*pad,height+2*pad,0,-pad,-pad)+mounts} />
      </clipPath>}
      {mounts === null && <mask id={uid + "-cuts"} maskUnits="userSpaceOnUse" x={-pad} y={-pad} width={width + pad * 2} height={height + pad * 2}>
        <rect x={-pad} y={-pad} width={width + pad * 2} height={height + pad * 2} fill="white" />
        {drills.map((hole, i) => <path key={i} d={hole.path} transform={placement(hole)} fill="black" />)}
      </mask>}
    </defs>
    <g transform={flip}>
      <g mask={mounts === null ? cuts : undefined} clipPath={mounts ? cuts : undefined} pointerEvents="none">
        {selected && <g fill="none" opacity="var(--selection-plate-opacity)">
          <path {...shell} stroke="var(--selection-feather)" strokeWidth={5 * plateScale} />
          <path {...shell} stroke="var(--selection)" strokeWidth={3.5 * plateScale} />
        </g>}
        <path {...shell} data-perimeter="" fill="var(--card)" stroke={selected ? "var(--selection)" : "var(--border)"} strokeWidth={selected ? selectionWidth : 3} />
        <g clipPath={`url(#${uid}-edge)`}>
          {marks && <g transform={flip}><Silkscreen full={full} marks={marks} pxPerMm={pxPerMm} contactLabels={contactLabels} /></g>}
          {selected && <path data-plate-fill="" d={outline} fill="var(--selection)" opacity="var(--pcb-selection-opacity)" />}
          {openings.map((hole, i) => <Lip full={full} key={i} hole={hole} px={pxPerMm} />)}
        </g>
      </g>
      {onSelectionChange && <>
        <path {...shell} role="button" tabIndex={0} aria-label="Select board" aria-pressed={selected} fill="transparent"
          className="cursor-pointer outline-none focus-visible:stroke-selection" strokeDasharray="4 3" strokeWidth={2}
          onClick={() => onSelectionChange(!selected)}
          onKeyDown={event => {
            if (event.key === "Escape") onSelectionChange(false)
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault()
              if (!event.repeat) onSelectionChange(!selected)
            }
          }} />
        <g clipPath={`url(#${uid}-edge)`} fill="transparent" onClick={() => onSelectionChange(false)}>
          {drills.map((hole, i) => <path key={i} d={hole.path} transform={placement(hole)}><title>{hole.kind}</title></path>)}
        </g>
      </>}
    </g>
  </svg>
}
