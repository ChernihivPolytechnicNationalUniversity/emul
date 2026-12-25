import type { Region } from "@/components/field/wire-cuts"
import { veilStops, type NameVeil } from "./board/board-names"

export function NameVeilMask({ id, extent, veils }: { id: string; extent: Region; veils: readonly NameVeil[] }) {
  return (
    <mask id={id} maskUnits="userSpaceOnUse" {...extent}>
      <rect {...extent} fill="white" />
      {veils.map((veil, i) => (
        <linearGradient key={i} id={`${id}-${i}`} x2={veil.axis === "x" ? 1 : 0} y2={veil.axis === "y" ? 1 : 0}>
          {veilStops(veil).map(([offset, kept]) => (
            <stop key={offset} offset={offset} stopColor="black" stopOpacity={1 - kept} />
          ))}
        </linearGradient>
      ))}
      {veils.map(({ box }, i) => (
        <rect key={i} data-name-veil="" x={box.x} y={box.y} width={box.w} height={box.h} fill={`url(#${id}-${i})`} />
      ))}
    </mask>
  )
}
