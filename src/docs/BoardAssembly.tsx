import { useCallback, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react"
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Maximize, Minus, Plus, RotateCcw, RotateCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useElementSize } from "@/hooks/use-element-size"
import { GRID } from "@/schematic/grid"
import type { HeaderRotation } from "@/schematic/pin-header"
import { MM_PER_CELL as pitch } from "@/schematic/usb-connectors"
import { BoardFace } from "@/components/field/board/BoardFace"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { fitAssembly } from "@/schematic/boards/fit"
import type { PartStates } from "@/schematic/boards/controls"
import type { PartState } from "@/schematic/types"
import { moveView, sourceFor, zoomView } from "@/schematic/boards/model"

export type Settings = { model: string; rotation: HeaderRotation; detail: "Focus" | "All parts"; zoom: number; x: number; y: number }
type Preview = { model: string; zoom?: number; lit?: string; inspect?: { id: string; choose: (id: string) => void } }
type Actions = Pick<Preview,"lit" | "inspect"> & { onRotate: (rotation: HeaderRotation) => void; onDetail?: (detail: Settings["detail"]) => void }
type Camera = ReturnType<typeof fitAssembly>
type Drag = { sx: number; sy: number; id: number; x: number; y: number; origin: Camera; frame: number; next: Camera; moved: boolean; deselects: boolean }

const directions = [
  ["left", -32, 0, ChevronLeft], ["up", 0, -32, ChevronUp], ["down", 0, 32, ChevronDown], ["right", 32, 0, ChevronRight],
] as const
const transform = (v: Camera) => `translate(${v.x} ${v.y}) scale(${v.scale})`

function Workspace({ model, zoom, x, y, rotation, detail, onRotate, onDetail, lit, inspect }: Settings & Actions) {
  const example = !!onDetail
  const layout = boardLayoutOf(sourceFor(model))!
  const source = sourceFor(model)
  const host = useRef<HTMLDivElement>(null)
  const canvas = useRef<SVGSVGElement>(null)
  const group = useRef<SVGGElement>(null)
  const drag = useRef<Drag | null>(null)
  const { width, height } = useElementSize(host)
  const [selected, select] = useState(false)
  const [states, setStates] = useState<PartStates>(() => lit ? { [lit]: { on: true } } : {})
  const changePart = useCallback((id: string, state: PartState) => setStates(all => ({ ...all,[id]: { ...all[id],...state } })),[])
  const [pin, pick] = useState<{ ref: string; id: string }>()
  const [custom, setCamera] = useState<Camera>()
  const motion = useRef<{ frame: number; target: Camera; last: number; input: number } | null>(null)
  function stopZoom() {
    if (motion.current) cancelAnimationFrame(motion.current.frame)
    motion.current = null
  }
  function change(next?: Camera) {
    stopZoom()
    setCamera(next)
  }
  const fit = useMemo(() => fitAssembly(layout,source,width || 864,height || 560,rotation),[layout,source,width,height,rotation])
  const [settings, remember] = useState({ zoom,x,y })
  if (settings.zoom !== zoom || settings.x !== x || settings.y !== y) {
    remember({ zoom,x,y })
    setCamera(undefined)
  }
  const scale = zoom ? zoom*GRID/(pitch*100) : fit.scale
  const view = custom ?? moveView(zoomView(fit,scale/fit.scale,width/2,height/2),x,y)
  const percent = Math.round(view.scale*pitch*100/GRID)
  const ready = width > 0 && height > 0
  const choosePin = useCallback((next?: { ref: string; id: string }) => {
    pick(next)
    if (next) inspect?.choose(next.id)
  },[inspect])
  const shown = useRef(view)
  const zoomAtCenter = (factor: number) => change(zoomView(shown.current,factor,width/2,height/2))
  const turn = (delta: number) => onRotate((rotation+delta+360)%360 as HeaderRotation)

  useLayoutEffect(() => {
    if (!motion.current) shown.current = view
  },[view])

  useLayoutEffect(() => {
    const svg = canvas.current!
    const instant = matchMedia("(prefers-reduced-motion: reduce)")
    function tick() {
      const state = motion.current
      if (!state) return
      const now = performance.now()
      const from = shown.current
      const { target } = state
      if (now-state.input >= 110 || Math.abs(target.scale-from.scale) < 1e-9) {
        shown.current = target
        setCamera(target)
        motion.current = null
        return
      }
      const fraction = 1-Math.exp(-Math.max(8,now-state.last)/28)
      const scale = from.scale*(target.scale/from.scale)**fraction
      const progress = (scale-from.scale)/(target.scale-from.scale)
      const next = { scale,x:from.x+(target.x-from.x)*progress,y:from.y+(target.y-from.y)*progress }
      shown.current = next
      setCamera(next)
      state.last = now
      state.frame = requestAnimationFrame(tick)
    }
    function wheel(event: WheelEvent) {
      event.preventDefault()
      if (drag.current) return
      const box = svg.getBoundingClientRect()
      const dx = (event.clientX-box.left)*svg.clientWidth/box.width
      const dy = (event.clientY-box.top)*svg.clientHeight/box.height
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1)
      if (!delta) return
      const from = shown.current
      const pending = motion.current?.target
      const base = pending && (pending.scale-from.scale)*delta < 0 ? pending : from
      const target = zoomView(base, Math.exp(-delta*.0018), dx,dy)
      if (instant.matches) {
        stopZoom()
        shown.current = target
        setCamera(target)
        return
      }
      const now = performance.now()
      if (motion.current) {
        motion.current.target = target
        motion.current.input = now
      } else motion.current = { target,last:now,input:now,frame:requestAnimationFrame(tick) }
    }
    svg.addEventListener("wheel",wheel,{ passive: false })
    return () => {
      svg.removeEventListener("wheel",wheel)
      stopZoom()
    }
  },[zoom,x,y,rotation,width,height])

  function cancel() {
    const state = drag.current
    if (!state) return
    drag.current = null
    cancelAnimationFrame(state.frame)
    group.current?.setAttribute("transform",transform(state.origin))
    if (canvas.current?.hasPointerCapture(state.id)) canvas.current.releasePointerCapture(state.id)
  }

  useLayoutEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      if (motion.current) change(shown.current)
      if (drag.current) cancel()
      else {
        select(false)
        pick(undefined)
      }
    }
    window.addEventListener("keydown",escape)
    window.addEventListener("blur",cancel)
    return () => {
      window.removeEventListener("keydown",escape)
      window.removeEventListener("blur",cancel)
      cancel()
    }
  },[])

  function start(event: PointerEvent<SVGSVGElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return
    if (motion.current) change(shown.current)
    const target = event.target as Element
    if (target.closest("[data-ref]") && target.closest('[role="button"],[role="switch"],[role="slider"],.joystick')) return
    const svg = event.currentTarget
    const box = svg.getBoundingClientRect()
    const onBoard = target !== svg && !target.closest("[data-pcb] g[clip-path]")
    drag.current = {
      id: event.pointerId, x: event.clientX, y: event.clientY, origin: shown.current, frame: 0, next: shown.current, moved: false, deselects: selected || !onBoard,
      sx: svg.clientWidth/box.width, sy: svg.clientHeight/box.height,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    event.currentTarget.focus({ preventScroll: true })
    pick(undefined)
    if (onBoard) select(true)
  }

  function move(event: PointerEvent<SVGSVGElement>, finish = false) {
    const state = drag.current
    if (!state || event.pointerId !== state.id) return
    const dx = event.clientX-state.x, dy = event.clientY-state.y
    state.moved ||= Math.hypot(dx,dy) >= 3
    if (state.moved) state.next = moveView(state.origin,dx*state.sx,dy*state.sy)
    if (finish) {
      drag.current = null
      cancelAnimationFrame(state.frame)
      if (state.moved) change(state.next)
      else if (state.deselects) select(false)
      return
    }
    if (!state.frame && state.moved) state.frame = requestAnimationFrame(() => {
      state.frame = 0
      group.current?.setAttribute("transform",transform(state.next))
    })
  }

  return <div data-assembly={model} data-slot="component" className="relative max-w-full overflow-hidden rounded-lg bg-background text-foreground"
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
          onClick={() => change(moveView(shown.current,dx,dy))}><Icon /></Button>)}
      </div>
      <Button variant="outline" size="icon" aria-label="Zoom out" disabled={percent <= 5} onClick={() => zoomAtCenter(.8)}><Minus /></Button>
      <Button variant="ghost" className="w-16 tabular-nums" title="Reset to 100%" aria-label={percent + "% zoom, reset to actual size"} onClick={() => zoomAtCenter(GRID/(pitch*shown.current.scale))}>{percent}%</Button>
      <Button variant="outline" size="icon" aria-label="Zoom in" disabled={percent >= 600} onClick={() => zoomAtCenter(1.25)}><Plus /></Button>
      <Button variant="outline" onClick={() => change(undefined)}><Maximize />Fit</Button>
    </div>}
    <div ref={host} style={{ height: example ? "max(280px, calc(100dvh - 112px))" : "min(68vh, 560px)" }}>
      <svg ref={canvas} aria-label={source.name + " interactive preview"} role="group" tabIndex={0} data-rotation={rotation} data-detail={detail}
        width="100%" height="100%" data-zoom={percent} className="block cursor-grab touch-none select-none overflow-hidden rounded-md outline-none focus-visible:ring-inset focus-visible:ring-1 focus-visible:ring-ring active:cursor-grabbing"
        style={{ backgroundImage: "radial-gradient(var(--border) 1px, transparent 1px)", backgroundSize: "20px 20px" }}
        onClickCapture={event => { if (event.detail && (event.target as Element).closest("[data-pcb]")) event.stopPropagation() }}
        onPointerDown={start} onPointerMove={event => move(event)} onPointerUp={event => move(event,true)}
        onLostPointerCapture={event => { if (event.pointerId === drag.current?.id) cancel() }}
        onPointerCancel={event => { if (event.pointerId === drag.current?.id) cancel() }}
        onKeyDown={event => {
          if (drag.current || event.ctrlKey || event.metaKey || event.altKey) return
          if (event.code === "KeyR" || event.key.toLowerCase() === "r") {
            event.preventDefault()
            if (!event.repeat) turn(event.shiftKey ? -90 : 90)
            return
          }
          if (event.target !== event.currentTarget) return
          const arrow = directions.find(([dir]) => "arrow"+dir === event.key.toLowerCase())
          if (arrow) change(moveView(shown.current,arrow[1],arrow[2]))
          else if (event.key === "+" || event.key === "=") zoomAtCenter(1.25)
          else if (event.key === "-") zoomAtCenter(.8)
          else if (event.key === "0") change(undefined)
          else if (event.key === " " || event.key === "Enter") select(!selected)
          else return
          event.preventDefault()
        }}>
        {ready && <g ref={group} data-board-view="" transform={transform(view)}>
          <g transform={`rotate(${rotation} ${layout.width/2} ${layout.height/2})`}>
            <BoardFace layout={layout} source={source} px={view.scale} selected={selected} select={select}
              rotation={rotation} focus={detail === "Focus"} pin={pin} states={states} change={changePart} lampsByHand inspect={inspect?.id} pick={inspect ? choosePin : pick} />
          </g>
        </g>}
      </svg>
    </div>
  </div>
}

export function BoardAssembly(settings: Settings & Pick<Actions,"onRotate">) {
  return <Workspace {...settings} key={settings.model} />
}

export function BoardPreview({ model, zoom = 0, lit, inspect }: Preview) {
  const [rotation, rotate] = useState<HeaderRotation>(0)
  return <Workspace key={model} model={model} zoom={zoom} x={0} y={0} rotation={rotation} onRotate={rotate}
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
    <Workspace key={id} model={id} zoom={0} x={0} y={0} rotation={rotation} onRotate={rotate} detail={detail} onDetail={setDetail} />
  </div>
}
