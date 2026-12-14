import { useId } from "react"
import { DIR, objectPins, objectSize, type RoutedWire } from "@/schematic/geometry"
import { GRID } from "@/schematic/grid"
import type { ComponentDef, PlacedObject, Rotation } from "@/schematic/types"
import { autoNetColor, wireColorVar } from "@/schematic/wire-colors"
import { SimStore } from "@/sim/sim-store"
import { ComponentView } from "./ComponentView"
import { fieldDetail } from "./detail"
import { PinLayer } from "./PinLayer"
import { WIRE_PX } from "./wire-style"

const idle = new SimStore()
const noop = () => {}

export type IcSymbolProps = {
  definition: ComponentDef
  props?: Record<string, string>
  numbers?: boolean
  wires?: "none" | "outward" | "parallel" | "mixed"
  rotation?: Rotation
  mirror?: boolean
  textScale?: number
  zoom?: number
  sim?: SimStore
}

/** Standalone view of the very same body, parts, fields and terminals used by DotField. */
export function IcSymbol({ definition, props, numbers, wires = "none", rotation = 0, mirror = false, textScale = 1, zoom = 1, sim = idle }: IcSymbolProps) {
  const id = useId()
  const grid = GRID * zoom
  const detail = fieldDetail(grid, 1, 1, textScale)
  const { w, h } = objectSize(definition, rotation)
  const object: PlacedObject = {
    id, def: definition.id, x: 2 * grid, y: 2 * grid, rotation, mirror,
    props: { ref: (definition.prefix ?? "U") + "1", ...props },
  }
  const colors = new Map<string, string>()
  const routes: RoutedWire[] = wires === "none" ? [] : objectPins(object, grid, definition).flatMap(({ pin, point, key }, i) => {
    if (pin.kind === "nc" || (wires === "mixed" && i % 2 === 0)) return []
    const { x, y } = DIR[pin.side]
    const end = wires === "parallel"
      ? { x: point.x + y * grid, y: point.y - x * grid }
      : { x: point.x + x * grid, y: point.y + y * grid }
    colors.set(key, wireColorVar(autoNetColor([pin.kind])))
    return [{ id: key, pts: [point, end], owner: [0] }]
  })
  return (
    <div
      className="relative bg-background text-foreground"
      style={{
        width: (w + 4) * grid, height: (h + 4) * grid,
        backgroundSize: `${grid}px ${grid}px`, backgroundPosition: `${grid / 2}px ${grid / 2}px`,
        backgroundImage: "radial-gradient(circle, color-mix(in srgb, var(--foreground) 18%, transparent) 1px, transparent 1.5px)",
      }}
    >
      <ComponentView definition={definition} object={object} grid={grid} detail={detail} selected={false} sheeted={false} parts={{}} sim={sim}
        onBodyPointerDown={noop} onBodyPointerMove={noop} onBodyPointerUp={noop} onBodyContextMenu={noop} onPartChange={noop} />
      <svg className="absolute inset-0 size-full" aria-hidden="true">
        {routes.map(({ id, pts: [a, b] }) => <line key={id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={colors.get(id)} strokeWidth={WIRE_PX} />)}
      </svg>
      <PinLayer definition={definition} objects={[object]} grid={grid} detail={detail} routes={routes} showPinNumbers={numbers}
        selected={new Set()} contacts={new Map()} connected={key => colors.has(key)} netColor={key => colors.get(key)}
        onPinPointerDown={noop} onPinPointerMove={noop} onPinPointerUp={noop} />
    </div>
  )
}
