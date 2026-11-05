import type { Point } from "@/schematic/geometry"
import type { HeldChannel, ProbePoint, Tips } from "./use-measure"

/** A watched bus's probe on a pin: a dot in the bus's colour, its name and signal beside it ("I2C1 SDA"). */
export type BusTap = { key: string; at: Point; /** Away from the part, along the pin. */ out: Point; color: string; label: string }

const LIVE_COLOR = "#ef4444"

/**
 * The probe tips on the field, drawn in world coordinates above everything else: a coloured
 * ring with a + for the live lead, a − for the common one, and a dashed span between them.
 * The probe being placed is red; channels held for the oscilloscope keep their own colour.
 */
export function MeasureLayer({ tips, held, grid, taps = [] }: { tips: Tips; held: HeldChannel[]; grid: number; taps?: readonly BusTap[] }) {
  if (!tips.a && held.length === 0 && taps.length === 0) return null
  return (
    <svg data-slot="probe-tips" className="pointer-events-none absolute top-0 left-0 overflow-visible" width={1} height={1}>
      {taps.map((t) => (
        <Tap key={t.key} tap={t} grid={grid} />
      ))}
      {held.map((c) => (
        <Pair key={c.id} a={c.tips.a} b={c.tips.b} color={c.color} grid={grid} />
      ))}
      {tips.a && <Pair a={tips.a} b={tips.b} color={LIVE_COLOR} grid={grid} />}
    </svg>
  )
}

function Pair({ a, b, color, grid }: { a: ProbePoint; b: ProbePoint | null; color: string; grid: number }) {
  return (
    <g>
      {b && (
        <line
          x1={a.at.x}
          y1={a.at.y}
          x2={b.at.x}
          y2={b.at.y}
          stroke={color}
          strokeOpacity={0.6}
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
          strokeDasharray={`${grid * 0.25} ${grid * 0.25}`}
        />
      )}
      <Tip at={a.at} grid={grid} color={color} live />
      {b && <Tip at={b.at} grid={grid} color={color} />}
    </g>
  )
}

function Tip({ at, grid, color, live = false }: { at: Point; grid: number; color: string; live?: boolean }) {
  const r = grid * 0.34
  return (
    <g>
      <circle cx={at.x} cy={at.y} r={r} className="fill-background" stroke={color} strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
      <path
        d={live ? `M${at.x - r * 0.45} ${at.y} H${at.x + r * 0.45} M${at.x} ${at.y - r * 0.45} V${at.y + r * 0.45}` : `M${at.x - r * 0.45} ${at.y} H${at.x + r * 0.45}`}
        stroke={color}
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
        strokeLinecap="round"
      />
    </g>
  )
}

function Tap({ tap, grid }: { tap: BusTap; grid: number }) {
  const r = grid * 0.22
  const { x, y } = tap.at
  return (
    <g data-bus-tap={tap.key}>
      <circle cx={x} cy={y} r={r} fill={tap.color} className="stroke-background" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      <text
        x={x + tap.out.x * grid * 0.9}
        y={y + tap.out.y * grid * 0.9 - (tap.out.y === 0 ? r * 1.2 : 0)}
        textAnchor={tap.out.x < 0 ? "end" : tap.out.x > 0 ? "start" : "middle"}
        dominantBaseline={tap.out.y > 0 ? "hanging" : "auto"}
        fontSize={grid * 0.42} fontWeight={600} fill={tap.color} className="stroke-background" strokeWidth={3} paintOrder="stroke" vectorEffect="non-scaling-stroke" style={{ fontFamily: "ui-monospace, monospace" }}>
        {tap.label}
      </text>
    </g>
  )
}
