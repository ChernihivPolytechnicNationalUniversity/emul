import { CENTRED } from "./text-baseline"
import type { PartLabelSpec } from "@/schematic/part-label"

export function PartLabel({ print }: { print: (PartLabelSpec & { x: number; y: number }) | null }) {
  if (!print) return null
  return <text data-feature="label" pointerEvents="none" className="fill-foreground font-mono" textAnchor="middle" dy={CENTRED}
    fontSize={print.size} transform={`translate(${print.x} ${print.y}) rotate(${print.angle})`}>{print.text}</text>
}
