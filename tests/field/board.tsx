import { flushSync } from "react-dom"
import { createRoot } from "react-dom/client"
import { ComponentView } from "@/components/field/ComponentView"
import { fieldDetail } from "@/components/field/detail"
import type { LiveView } from "@/components/field/live-view"
import { GRID } from "@/schematic/grid"
import { partKey, type PartState } from "@/schematic/types"
import { SimStore } from "@/sim/sim-store"
import "@/index.css"

type Readout = Parameters<SimStore["push"]>[0]
type Reported = { levels?: Record<string, number>; digital?: unknown; display?: ReturnType<Readout["display"]> }

const ID = "B"
const cleanups: (() => void)[] = []
export const unmountAll = () => cleanups.splice(0).forEach((unmount) => unmount())

export function showBoard(def: string, cellPx: number, { live, onPart, onBody }: { live?: LiveView; onPart?: (part: string, state: PartState) => void; onBody?: () => void } = {}) {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const sim = new SimStore()
  const scale = cellPx / GRID
  let parts: Record<string, PartState> = {}
  let props: Record<string, string> = {}
  const nothing = () => {}
  const draw = () => flushSync(() => root.render(
    <div style={{ position: "absolute", left: 40, top: 40, transform: `scale(${scale})`, transformOrigin: "0 0" }}>
      <ComponentView object={{ id: ID, def, x: 0, y: 0, props }} grid={GRID} detail={fieldDetail(GRID, scale, 1)} live={live} sheeted={false} selected={false} parts={parts} sim={sim}
        onBodyPointerDown={onBody ?? nothing} onBodyPointerMove={nothing} onBodyPointerUp={nothing} onBodyContextMenu={nothing} onPartChange={(_, part, state) => onPart?.(part, state)} />
    </div>,
  ))
  const unmount = () => {
    root.unmount()
    host.remove()
  }
  cleanups.push(unmount)
  draw()
  return {
    host,
    unmount,
    set(states: Record<string, PartState>, settings: Record<string, string> = {}) {
      props = settings
      parts = Object.fromEntries(Object.entries(states).map(([part, state]) => [partKey(ID, part), state]))
      draw()
    },
    report({ levels = {}, digital, display }: Reported) {
      flushSync(() => sim.push({
        live: true, damage: {}, readings: () => [], digital: () => digital, display: () => display,
        parts: Object.fromEntries(Object.entries(levels).map(([part, level]) => [partKey(ID, part), { level }])),
      } as unknown as Readout))
    },
    stop() {
      flushSync(() => sim.push({ live: false, parts: {}, damage: {}, readings: () => [], digital: () => undefined, display: () => undefined } as unknown as Readout))
    },
  }
}
