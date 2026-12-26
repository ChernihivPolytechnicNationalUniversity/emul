import type { CSSProperties, ReactNode } from "react"
import type { Touch } from "@/schematic/boards/controls"
import type { Tier } from "@/schematic/detail"
import { displayPanels, displayShapes, type DisplayPanelName } from "@/schematic/display-panel"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { LiveGlass, TouchGlass, type GlassPart } from "./DisplayGlass"
import type { LiveFeed } from "./live-feed"
import { PartLabel } from "./PartLabel"

type DisplayPanelProps = {
  name: string
  package: DisplayPanelName
  tier: Tier
  angle?: number
  label?: PartLabelSpec
  glass?: string
  children?: ReactNode
  picture?: GlassPart
  feed?: LiveFeed
  onTouch?: (touch: Touch) => void
}

export function DisplayPanel({ name, package: panel, tier, angle = 0, label, glass, children, picture, feed, onTouch }: DisplayPanelProps) {
  const shown = picture && feed ? <LiveGlass part={picture} feed={feed} /> : children
  const occupied = shown != null && shown !== false
  const shapes = displayShapes(panel, tier, occupied)
  const { width, height, active } = displayPanels[panel]
  const { print } = partLayout(width, height, angle, tier === "full" ? label : undefined)
  return <>
    <g data-display-panel="" data-tier={tier} role="img" aria-label={name} transform={`rotate(${angle})`}
      style={glass ? { "--panel-glass": glass } as CSSProperties : undefined}>
      <g>
        {shapes.map(({ role, ...rect }, index) =>
          <rect key={index} data-feature={role} strokeWidth={1} vectorEffect="non-scaling-stroke" {...rect} />)}
      </g>
      {occupied && <foreignObject data-feature="screen" {...active}>{shown}</foreignObject>}
      {onTouch && picture?.type === "display" && <TouchGlass part={picture} area={active} onTouch={onTouch} />}
    </g>
    <PartLabel print={print} />
  </>
}
