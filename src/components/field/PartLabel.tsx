import type { PartLabelSpec } from "@/schematic/part-label"

export function PartLabel({ print }: { print: (PartLabelSpec & { x: number; y: number }) | null }) {
  if (!print) return null
  return <text data-feature="label" className="fill-foreground font-mono" textAnchor="middle" dominantBaseline="central"
    fontSize={print.size} transform={`translate(${print.x} ${print.y}) rotate(${print.angle})`}>{print.text}</text>
}
