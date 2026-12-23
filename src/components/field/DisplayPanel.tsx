import type { CSSProperties, ReactNode } from "react"
import type { Tier } from "@/schematic/detail"
import { displayPanels, displayShapes, type DisplayPanelName } from "@/schematic/display-panel"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { PartLabel } from "./PartLabel"

type DisplayPanelProps = {
  panel: DisplayPanelName
  tier: Tier
  angle?: number
  label?: PartLabelSpec
  glass?: string
  children?: ReactNode
}

export function DisplayPanel({ panel, tier, angle = 0, label, glass, children }: DisplayPanelProps) {
  const occupied = children != null && children !== false
  const shapes = displayShapes(panel, tier, occupied)
  const { width, height, active } = displayPanels[panel]
  const { print } = partLayout(width, height, angle, tier === "full" ? label : undefined)
  return <>
    <g data-display-panel="" data-tier={tier} transform={`rotate(${angle})`}
      style={glass ? { "--panel-glass": glass } as CSSProperties : undefined}>
      <g>
        {shapes.map(({ role, ...rect }, index) =>
          <rect key={index} data-feature={role} strokeWidth={1} vectorEffect="non-scaling-stroke" {...rect} />)}
      </g>
      {occupied && <foreignObject data-feature="screen" {...active}>{children}</foreignObject>}
    </g>
    <PartLabel print={print} />
  </>
}
