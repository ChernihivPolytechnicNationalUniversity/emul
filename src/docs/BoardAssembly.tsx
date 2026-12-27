import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Maximize, Minus, Plus, RotateCcw, RotateCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useEvent } from "@/hooks/use-event"
import { useElementSize } from "@/hooks/use-element-size"
import { GRID } from "@/schematic/grid"
import type { HeaderRotation } from "@/schematic/pin-header"
import type { PinInspection } from "@/components/field/PinLayer"
import { BoardView } from "@/components/field/BoardView"
import { SelectionLayer } from "@/components/field/SelectionLayer"
import { fieldDetail } from "@/components/field/detail"
import { MAX_SCALE, MIN_SCALE, useViewport } from "@/components/field/use-viewport"
import type { Patch } from "@/schematic/boards/controls"
import { boardLayoutOf } from "@/schematic/boards/seal"
import { fitAssembly } from "@/schematic/boards/fit"
import { sourceFor } from "@/schematic/boards/model"
import { capsFit, coveredPins } from "@/schematic/covered-posts"
import { ensureDefs } from "@/schematic/registry"
import { emptySchematic } from "@/schematic/types"
import { placedObject } from "@/schematic/wire-edits"
import { useSchematic } from "@/schematic/use-schematic"
import { assemblyLamps } from "./assembly-lamps"

export type Settings = { model: string; rotation: HeaderRotation; detail: "Focus" | "All parts"; zoom: number; x: number; y: number }
type Preview = { model: string; zoom?: number; lit?: string; inspect?: PinInspection }
type Actions = Pick<Preview,"lit" | "inspect"> & { onRotate: (rotation: HeaderRotation) => void; onDetail?: (detail: Settings["detail"]) => void }

const directions = [
  ["left", -32, 0, ChevronLeft], ["up", 0, -32, ChevronUp], ["down", 0, 32, ChevronDown], ["right", 32, 0, ChevronRight],
] as const

function Workspace({ model, zoom, x, y, rotation, detail, onRotate, onDetail, lit, inspect }: Settings & Actions) {
  const example = !!onDetail
  const { doc, load, setPart, selectObject, selectedObjects, deselectAll } = useSchematic(GRID)
  const displayed = doc.objects[0]?.def ?? model
  const { source, lamps } = useMemo(() => ({ source: sourceFor(displayed), lamps: assemblyLamps(lit) }), [displayed, lit])
  const layout = boardLayoutOf(source)!
  const viewport = useViewport(GRID, undefined, 0, "local")
  const { containerRef, contentRef, live, scale, setNow, zoomed, panBy } = viewport
  const { width, height } = useElementSize(containerRef)
  const spacePress = useRef(false)
  const object = useMemo(() => doc.objects[0] && { ...doc.objects[0], rotation }, [doc.objects, rotation])
  const toggle = () => {
    if (object) selectObject(object.id, true)
  }
  const mayTurn = useEvent((id: string, patches: readonly Patch[]) => capsFit(doc, id, patches))
  const covered = useMemo(() => new Set(coveredPins(doc)), [doc])
  const fit = useMemo(() => fitAssembly(layout, source, width, height, rotation), [layout, source, width, height, rotation])
  const percent = Math.round(scale * 100)
  const turn = (delta: number) => onRotate((rotation+delta+360)%360 as HeaderRotation)

  useEffect(() => {
    let active = true
    const open = () => {
      if (active) load(placedObject(emptySchematic(), { id: "B", def: model, x: 0, y: 0 }))
    }
    const loading = ensureDefs([model])
    if (loading) loading.then(open)
    else open()
    return () => { active = false }
  }, [load, model])

  useLayoutEffect(() => {
    if (!width || !height) return
    const view = zoom ? zoomed(fit, zoom / (100*fit.scale), width/2, height/2) : fit
    setNow({ ...view, x: view.x+x, y: view.y+y })
  }, [width, height, fit, zoom, zoomed, x, y, setNow])

  return <div data-assembly={source.id} data-slot="component" className="relative max-w-full overflow-hidden rounded-lg bg-background text-foreground"
    style={{ width: example ? "calc(100vw - 32px)" : "min(88vw, 864px)" }}>
    {onDetail && <div className="flex flex-wrap items-center gap-1 pb-2">
      {layout.models.length === 1 && <span className="mr-auto pl-2 text-sm font-medium">{source.name}</span>}
      <select aria-label="Detail" className="rounded-md border bg-background px-2 py-1 text-sm" value={detail}
        onChange={event => onDetail(event.currentTarget.value as Settings["detail"])}>
        <option>Focus</option><option>All parts</option>
      </select>
      <div className="flex items-center gap-0.5" role="group" aria-label="Board rotation">
        <Button variant="ghost" size="icon-sm" aria-label="Rotate counterclockwise" title="Rotate counterclockwise (Shift+R)" onClick={() => turn(-90)}><RotateCcw /></Button>
        <span className="w-10 text-center text-sm tabular-nums">{rotation}°</span>
        <Button variant="ghost" size="icon-sm" aria-label="Rotate clockwise" title="Rotate clockwise (R)" onClick={() => turn(90)}><RotateCw /></Button>
      </div>
      <div className="flex items-center gap-0.5" role="group" aria-label="Move preview">
        {directions.map(([name,dx,dy,Icon]) => <Button key={name} variant="ghost" size="icon-sm" aria-label={"Move " + name}
          title={"Move preview " + name}
          onClick={() => panBy(dx,dy)}><Icon /></Button>)}
      </div>
      <Button variant="outline" size="icon" aria-label="Zoom out" disabled={scale <= MIN_SCALE} onClick={viewport.zoomOut}><Minus /></Button>
      <Button variant="ghost" className="w-16 tabular-nums" title="Reset to 100%" aria-label={percent + "% zoom, reset to actual size"} onClick={() => viewport.zoomTo(1)}>{percent}%</Button>
      <Button variant="outline" size="icon" aria-label="Zoom in" disabled={scale >= MAX_SCALE} onClick={viewport.zoomIn}><Plus /></Button>
      <Button variant="outline" onClick={() => setNow(fit)}><Maximize />Fit</Button>
    </div>}
    <div ref={containerRef} aria-label={source.name + " interactive preview"} role="group" tabIndex={0}
      data-slot="dot-field-viewport" data-rotation={rotation} data-detail={detail} data-zoom={percent}
      style={{ height: example ? "max(280px, calc(100dvh - 112px))" : "min(68vh, 560px)" }}
      className="relative touch-none select-none overflow-clip rounded-md outline-none focus-visible:ring-inset focus-visible:ring-1 focus-visible:ring-ring"
      onPointerDownCapture={event => {
        spacePress.current = false
        if (viewport.isPanStart(event)) {
          event.stopPropagation()
          viewport.startPan(event)
        }
      }}
      onPointerDown={event => {
        if (event.button === 0 && event.target === event.currentTarget) deselectAll()
      }}
      onPointerMove={viewport.movePan}
      onPointerUp={viewport.endPan}
      onPointerCancel={viewport.endPan}
      onLostPointerCapture={viewport.endPan}
      onBlur={() => { spacePress.current = false }}
      onKeyUp={event => {
        if (event.code === "Space" && spacePress.current) {
          spacePress.current = false
          toggle()
        }
      }}
      onKeyDown={event => {
        if (event.key === "Escape") deselectAll()
        if (event.ctrlKey || event.metaKey || event.altKey) return
        if (event.code === "KeyR" || event.key.toLowerCase() === "r") {
          event.preventDefault()
          if (!event.repeat) turn(event.shiftKey ? -90 : 90)
          return
        }
        if (event.target !== event.currentTarget) return
        if (event.code === "Space" && !event.shiftKey && !event.repeat) spacePress.current = true
        if (event.key === "Enter" && !event.repeat) toggle()
        const arrow = directions.find(([dir]) => "arrow"+dir === event.key.toLowerCase())
        if (arrow) panBy(arrow[1],arrow[2])
        else if (event.key === "+" || event.key === "=") viewport.zoomIn()
        else if (event.key === "-") viewport.zoomOut()
        else if (event.key === "0") setNow(fit)
        else return
        event.preventDefault()
      }}>
      <div ref={contentRef} data-board-view="" data-slot="dot-field-content" className="absolute top-0 left-0 origin-top-left">
        {width > 0 && height > 0 && object &&
          <div key={object.def} data-body={object.id} className="absolute top-0 left-0">
            <BoardView def={source} object={object} grid={GRID} live={live} detail={fieldDetail(GRID, scale, 1)}
              focus={detail === "Focus"} parts={doc.parts} onPartChange={setPart} lamps={lamps} terminals={{ covered, inspect }}
              mayTurn={mayTurn} selected={selectedObjects.has(object.id)}
              onBodyPointerDown={event => {
                if (event.button !== 0 || !event.isPrimary) return
                containerRef.current?.focus({ preventScroll: true })
                toggle()
              }}>
              <SelectionLayer objects={[object]} wires={[]} selectedObjects={selectedObjects} grid={GRID} />
            </BoardView>
          </div>
        }
      </div>
    </div>
  </div>
}

export function BoardAssembly(settings: Settings & Pick<Actions,"onRotate">) {
  return <Workspace {...settings} />
}

export function BoardPreview({ model, zoom = 0, lit, inspect }: Preview) {
  const [rotation, rotate] = useState<HeaderRotation>(0)
  return <Workspace model={model} zoom={zoom} x={0} y={0} rotation={rotation} onRotate={rotate}
    detail="Focus" lit={lit} inspect={inspect} />
}

export function Example({ model }: { model: string }) {
  const [id, choose] = useState(model)
  const [rotation, rotate] = useState<HeaderRotation>(0)
  const [detail, setDetail] = useState<Settings["detail"]>("Focus")
  const layout = boardLayoutOf(sourceFor(model))!
  return <div>
    {layout.models.length > 1 && <select aria-label="Board model" value={id} onChange={event => choose(event.currentTarget.value)}
      className="mb-1 rounded-md border bg-background px-2 py-1 text-sm">
      {layout.models.map(value => <option key={value} value={value}>{sourceFor(value).name}</option>)}
    </select>}
    <Workspace model={id} zoom={0} x={0} y={0} rotation={rotation} onRotate={rotate} detail={detail} onDetail={setDetail} />
  </div>
}
