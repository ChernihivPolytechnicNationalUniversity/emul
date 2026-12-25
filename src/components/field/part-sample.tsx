import type { ReactNode } from "react"
import { partTier, type CellDetailed, type Tier } from "@/schematic/detail"
import { GRID } from "@/schematic/grid"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { externalLabel } from "./label-controls"
import { PartStage } from "./part-stage"
import type { SampleControls } from "./sample-controls"

type Drawing = { name: string; angle: number; tier: Tier; label?: PartLabelSpec; minHitSize: number }
type Props = {
  kind: CellDetailed
  title: string
  size: { width: number; height: number }
  args: SampleControls
  interactive?: boolean
  children: (drawing: Drawing) => ReactNode
}

const minimumTargetPx = 24

export function PartSample({ kind, title, size, args, interactive, children }: Props) {
  const { angle, zoom } = args
  const cell = GRID * zoom / 100
  const tier = args.tier === "auto" ? partTier(kind, cell) : args.tier
  const label = tier === "full" ? externalLabel(args.caption, args) : undefined
  const minHitSize = interactive ? minimumTargetPx * MM_PER_CELL / cell : 0
  const drawn = partLayout(size.width, size.height, angle, label)
  const target = partLayout(Math.max(size.width, minHitSize), Math.max(size.height, minHitSize), angle)
  return <PartStage zoom={zoom} bounds={{
    left: Math.min(drawn.left, target.left), right: Math.max(drawn.right, target.right),
    top: Math.min(drawn.top, target.top), bottom: Math.max(drawn.bottom, target.bottom),
  }}>{children({ name: label?.text ?? title, angle, tier, label, minHitSize })}</PartStage>
}
