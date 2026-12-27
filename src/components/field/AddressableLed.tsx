import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react"
import { addressableLeds, cornerMark, ledShapes, type AddressableLedPackage } from "@/schematic/addressable-led"
import type { Tier } from "@/schematic/detail"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { paintPixel, pixelStyle } from "./addressable-led-light"
import type { LiveFeed } from "./live-feed"
import { LedHalo, RoundLedLens } from "./LedLens"
import { PartLabel } from "./PartLabel"
import { ledUnit } from "./smd-led-detail"

type AddressableLedProps = {
  name: string
  package: AddressableLedPackage
  tier: Tier
  haloRadius?: number
  rgb?: number
  angle?: number
  mirror?: boolean
  showCorner?: boolean
  label?: PartLabelSpec
  index?: number
  feed?: LiveFeed
  ref?: Ref<SVGGElement>
}

export function AddressableLed({ name, package: housing, tier, haloRadius, rgb, angle = 0, mirror = false, showCorner = true, label, index = 0, feed, ref }: AddressableLedProps) {
  const led = useRef<SVGGElement>(null)
  useImperativeHandle(ref, () => led.current!)
  useLayoutEffect(() => feed?.watch(({ live, pixels }) => paintPixel(led.current!, live ? pixels?.[index] : undefined)), [feed, index])
  const shapes = ledShapes(housing, tier)
  const { body, span, lens, well } = addressableLeds[housing]
  const unit = ledUnit(body)
  const full = tier === "full"
  const { print } = partLayout(full ? span : body, body, angle, full ? label : undefined)
  return <>
    <g ref={led} data-addressable-led="" data-tier={tier} role="img" aria-label={name} transform={`rotate(${angle})${mirror ? " scale(-1 1)" : ""}`} {...pixelStyle(rgb)}>
      {!full && <LedHalo radius={haloRadius} unit={unit} />}
      {shapes.map(({ role, ...rect }, index) =>
        <rect key={index} data-feature={role} strokeWidth={1} vectorEffect="non-scaling-stroke" {...rect} />)}
      {full && showCorner && <path data-feature="corner" d={cornerMark(housing)} fill="color-mix(in oklch, var(--foreground) 14%, var(--secondary))"
        stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
      {tier === "simple" && <circle data-feature="lens" r={lens / 2} fill="var(--led-reduced)" />}
      {full && <g transform={`scale(${unit})`}>
        <RoundLedLens radius={lens / 2 / unit} well={well / 2 / unit} haloRadius={haloRadius} />
      </g>}
    </g>
    <PartLabel print={print} />
  </>
}
