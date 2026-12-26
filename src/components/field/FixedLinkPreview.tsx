import { partTier, type CellDetailed, type Tier } from "@/schematic/detail"
import { useState, type ReactNode } from "react"
import type { LinkSize } from "@/schematic/fixed-link"
import { GRID } from "@/schematic/grid"
import { partLayout, rotatedSize, signedTurn } from "@/schematic/part-label"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { externalLabel, type LabelControls } from "./label-controls"
import type { FixedLinkProps } from "./FixedLink"
import { gallery } from "./FixedLinkControls"
import { SolderBridge } from "./SolderBridge"
import { ZeroOhmLink } from "./ZeroOhmLink"
import { ZeroOhmSelector } from "./ZeroOhmSelector"

type Common = LinkSize & {
  angle: number
  initial: boolean
} & LabelControls & {
  caption: string
  zoom: number
  tier: "auto" | Tier
}

export type ResistorControls = Common & { showZero: boolean; printAngle: number; printScale: number }
export type SelectorControls = ResistorControls & { mirror: boolean }
export type SolderControls = Common & { pads: 2 | 3; mirror: boolean }

type FootprintProps = {
  kind: Extract<CellDetailed, "ZeroOhmSelector" | "ZeroOhmLink" | "SolderBridge">
  settings: Common
  children: (part: FixedLinkProps, active: boolean) => ReactNode
}

function Footprint({ kind, settings, children }: FootprintProps) {
  const { width, height, angle, caption, initial, tier: detail, zoom } = settings
  const [active, setActive] = useState(initial)
  const cellPx = GRID * zoom / 100
  const scale = cellPx / MM_PER_CELL
  const tier = detail === "auto" ? partTier(kind, cellPx) : detail
  const label = externalLabel(caption, settings)
  const { left, top, right, bottom } = partLayout(width, height, angle, tier === "full" ? label : undefined)
  const minHitSize = 24 / scale
  const hit = rotatedSize(Math.max(width, minHitSize), Math.max(height, minHitSize), angle)
  const x = Math.min(left, -hit.width / 2) - 5 / scale
  const y = Math.min(top, -hit.height / 2) - 5 / scale
  const w = Math.max(right, hit.width / 2) - x + 5 / scale
  const h = Math.max(bottom, hit.height / 2) - y + 5 / scale
  return <svg width={w * scale} height={h * scale} viewBox={[x, y, w, h].join(" ")}>
    {children({ width, height, angle, label, tier, minHitSize, onChange: setActive }, active)}
  </svg>
}

const zero = (args: ResistorControls) => args.showZero ? { angle: signedTurn(args.printAngle - args.angle), scale: args.printScale } : undefined

export function ZeroOhmSelectorPreview(args: SelectorControls) {
  return <Footprint key={String(args.initial)} kind="ZeroOhmSelector" settings={args}>
    {(part, right) => <ZeroOhmSelector {...part} value={right} mirror={args.mirror} print={zero(args)} />}
  </Footprint>
}

export function ZeroOhmLinkPreview(args: ResistorControls) {
  return <Footprint key={String(args.initial)} kind="ZeroOhmLink" settings={args}>
    {(part, fitted) => <ZeroOhmLink {...part} value={fitted} print={zero(args)} />}
  </Footprint>
}

export function SolderBridgePreview(args: SolderControls) {
  return <Footprint key={args.pads + String(args.initial)} kind="SolderBridge" settings={args}>
    {(part, active) => <SolderBridge {...part} pads={args.pads} value={active} mirror={args.pads === 3 && args.mirror} />}
  </Footprint>
}

export function DetailGallery({ children }: { children: (tier: Tier) => ReactNode }) {
  return <div className={gallery}>
    {(["full", "simple", "silhouette"] as const).map(tier =>
      <figure key={tier} className="grid justify-items-center gap-2">
        <div className="grid h-36 place-items-center">{children(tier)}</div>
        <figcaption className="capitalize">{tier}</figcaption>
      </figure>)}
  </div>
}
