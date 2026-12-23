import type { Ref } from "react"
import { addressableLeds, cornerMark, ledShapes, type AddressableLedPackage } from "@/schematic/addressable-led"
import type { Tier } from "@/schematic/detail"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { pixelStyle } from "./addressable-led-light"
import { PartLabel } from "./PartLabel"

type AddressableLedProps = {
  package: AddressableLedPackage
  tier: Tier
  rgb?: number
  angle?: number
  mirror?: boolean
  label?: PartLabelSpec
  ref?: Ref<SVGGElement>
}

export function AddressableLed({ package: name, tier, rgb, angle = 0, mirror = false, label, ref }: AddressableLedProps) {
  const shapes = ledShapes(name, tier)
  const { body, span, lens, well } = addressableLeds[name]
  const full = tier === "full"
  const { print } = partLayout(full ? span : body, body, angle, full ? label : undefined)
  return <>
    <g ref={ref} data-addressable-led="" data-tier={tier} transform={`rotate(${angle})${mirror ? " scale(-1 1)" : ""}`} {...pixelStyle(rgb)}>
      {full && <circle data-feature="halo" r={body * .9} fill="var(--pixel-color, none)" opacity="var(--pixel-halo, 0)" pointerEvents="none" />}
      {shapes.map(({ role, ...rect }, index) =>
        <rect key={index} data-feature={role} strokeWidth={1} vectorEffect="non-scaling-stroke" {...rect} />)}
      {full && <path data-feature="corner" d={cornerMark(name)} fill="color-mix(in oklch, var(--foreground) 14%, var(--secondary))"
        stroke="var(--muted-foreground)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
      {tier !== "silhouette" && <circle data-feature="lens" r={lens / 2} fill="var(--pixel-color, color-mix(in oklch, var(--foreground) 14%, var(--secondary)))"
        stroke="var(--muted-foreground)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
      {full && <circle data-feature="well" r={well / 2} fill="none" stroke="var(--muted-foreground)" strokeOpacity={.5} strokeWidth={1} vectorEffect="non-scaling-stroke" />}
    </g>
    <PartLabel print={print} />
  </>
}
