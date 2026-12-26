import type { PartShape } from "@/schematic/part-shape"

export function PartShapes({ shapes }: { shapes: PartShape[] }) {
  return shapes.map((shape, i) => {
    const paint = { "data-feature": shape.role, fill: shape.fill, stroke: shape.stroke ?? "none", strokeWidth: 1, vectorEffect: "non-scaling-stroke" as const }
    if (shape.tag === "path") return <path key={i} d={shape.d} {...paint} />
    if (shape.tag === "circle") return <circle key={i} cx={shape.x} cy={shape.y} r={shape.r} {...paint} />
    const { x, y, width, height, rx } = shape
    return <rect key={i} x={x - width / 2} y={y - height / 2} width={width} height={height} rx={rx} {...paint} />
  })
}
