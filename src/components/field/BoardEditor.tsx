import { GRID } from "@/schematic/grid"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { useId, useRef, useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { PCB } from "./PCB"
import { initialBoard, isCircular, shapeBoard, sampleShapes, shieldRoom, type Outline } from "@/schematic/boards/pcb-examples"
import "./board-editor.css"
import { useElementSize } from "@/hooks/use-element-size"
import { cut, openingKinds, type OpeningKind, type PcbOpening } from "@/schematic/pcb"

type Opening = Pick<PcbOpening, "kind" | "x" | "y" | "size" | "length" | "angle">
type BoardEditorProps = typeof initialBoard & {
  circular?: boolean
  onChange: (patch: Partial<typeof initialBoard>) => void
}

const pattern: Opening[] = [
  cut("Mount", 6, 6, 3.2), cut("Mount", 58, 6, 3.2),
  cut("Mount", 6, 36, 3.2), cut("Mount", 58, 36, 3.2),
  cut("Slot", 38, 19, 4, { length: 16, angle: -20 }),
]
const slots = new Set(["Slot", "Plated slot", "Edge slot"])
const routes = new Set(["Keyhole", "D cutout", "Hex cutout", "Curved slot", "Tapered route", "Overlapping drills"])
const round = (n: number) => Math.round(n * 100) / 100

function Numeric({ label, value, update, min, max }: {
  label: string
  value: number
  update: (next: number) => void
  min?: number
  max?: number
}) {
  const [draft, edit] = useState<string | null>(null)
  return <label>{label}
    <input type="number" step="any" min={min} max={max} value={draft ?? value}
      onChange={event => {
        const { value, valueAsNumber, validity } = event.currentTarget
        edit(value)
        if (value && validity.valid && Number.isFinite(valueAsNumber)) update(valueAsNumber)
      }}
      onBlur={() => edit(null)}
      onKeyDown={event => {
        if (event.key === "Enter") event.currentTarget.blur()
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
        event.preventDefault()
        const next = round(value + (event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 1 : .1))
        if (next >= (min ?? -Infinity) && next <= (max ?? Infinity)) {
          edit(null)
          update(next)
        }
      }} />
  </label>
}

function message(hole: Opening) {
  if (hole.kind === "Blind via" || hole.kind === "Tented via") return hole.kind === "Blind via" ? "Stops inside the board." : "The cover stays in place."
  if (hole.kind === "Counterbore" || hole.kind === "Countersink") return "Only the centre bore cuts through."
  if (hole.kind === "Castellation" || hole.kind === "Edge slot") return "Set X to 0 to cut into the left edge."
  if (routes.has(hole.kind)) return "Size scales the entire path proportionally."
  if (slots.has(hole.kind)) return "Length includes both rounded ends."
  if (hole.kind === "Window") return "Height is 1.65 times the tool size."
  return "The bore cuts through the board."
}

function machine(h: Opening) {
  const length = slots.has(h.kind) || h.kind === "Window" ? h.length : undefined
  return cut(h.kind, h.x, h.y, h.size, { angle: h.angle, length })
}

export function BoardSample(args: BoardEditorProps) {
  const circle = isCircular(args.shape)
  const width = circle ? args.diameter ?? initialBoard.diameter : args.width ?? initialBoard.width
  const height = circle ? args.diameter ?? initialBoard.diameter : args.height ?? initialBoard.height
  const radius = args.radius ?? initialBoard.radius
  if (![width, height].every(n => Number.isFinite(n) && n > 0) || !Number.isFinite(radius) || radius < 0) {
    return <p role="alert">Use positive dimensions and a non-negative corner radius.</p>
  }
  const profile = shapeBoard({ shape: args.shape, width, height, radius, shieldStep: args.shieldStep }, pattern.map(machine))
  return <PCB profile={profile} pxPerMm={Math.min(GRID / MM_PER_CELL, GRID * initialBoard.width / MM_PER_CELL / Math.max(width, height))} name="Board outline and openings" />
}

export function BoardEditor({ onChange, ...args }: BoardEditorProps) {
  const placementHelp = useId()
  const circle = isCircular(args.shape)
  const diameter = args.diameter ?? initialBoard.diameter
  const width = circle ? diameter : args.width ?? initialBoard.width
  const height = circle ? diameter : args.height ?? initialBoard.height
  const maxRadius = Math.min(width, height) / 2
  const radius = Math.min(maxRadius, args.radius ?? initialBoard.radius)
  const valid = [width, height].every(value => Number.isFinite(value) && value > 0) && Number.isFinite(radius) && radius >= 0
  const [holes, setHoles] = useState(pattern)
  const [active, select] = useState(pattern.length - 1)
  const [guides, show] = useState(true)
  const stage = useRef<HTMLDivElement>(null)
  const bounds = useElementSize(stage)
  const profile = valid ? shapeBoard({ shape: args.shape, width, height, radius, shieldStep: args.shieldStep }, holes.map(machine)) : undefined
  const fixed = profile ? profile.openings.length - holes.length : 0
  const px = Math.max(0, Math.min((bounds.width - 88) / width, (bounds.height - 84) / height))
  const hole = holes[active]
  const change = (i: number, patch: Partial<Opening>) => {
    setHoles(prev => prev.map((old, j) => i === j ? { ...old, ...patch } : old))
  }
  const adjust = (patch: Partial<Opening>) => change(active, patch)
  const add = () => {
    let x = width / 2
    let y = height / 2
    for (let i = 1; i <= holes.length && holes.some(h => Math.hypot(x - h.x, y - h.y) < (h.size + 4) / 2); i++) {
      x = width * (.2 + (i * .373) % .6)
      y = height * (.2 + (i * .229) % .6)
    }
    setHoles([...holes, cut("Mount", round(x), round(y), 3.2)])
    select(holes.length)
    show(true)
  }
  const remove = () => {
    setHoles(holes.filter((_, index) => index !== active))
    select(Math.min(active, holes.length - 2))
  }
  const slot = hole && slots.has(hole.kind)
  const window = hole?.kind === "Window"
  const canRotate = hole && (slot || window || routes.has(hole.kind) || hole.kind === "Square land")
  const within = hole && hole.x >= 0 && hole.y >= 0 && hole.x <= width && hole.y <= height
  return <div className="board-editor sb-unstyled">
    <div role="group" aria-label="Board dimensions">
      <div className="board-heading">
        <strong>Board</strong>
        <span>The preview scales to fit. Resizing keeps openings at the same X and Y.</span>
      </div>
      <div className="board-top">
        <label>Outline<select aria-label="Outline" value={args.shape} onChange={e => onChange({ shape: e.target.value as Outline["shape"] })}>
          {sampleShapes.map(shape => <option key={shape}>{shape}</option>)}
        </select></label>
        {circle ? <Numeric label="Board diameter (mm)" value={diameter} min={Number.MIN_VALUE} update={diameter => onChange({ diameter })} /> : <>
          <Numeric label="Board width (mm)" value={width} min={Number.MIN_VALUE} update={width => onChange({ width })} />
          <Numeric label="Board height (mm)" value={height} min={Number.MIN_VALUE} update={height => onChange({ height })} />
        </>}
        {args.shape === "Rounded" && <Numeric label="Corner radius (mm)" min={0} max={maxRadius} value={radius} update={radius => onChange({ radius })} />}
        {args.shape === "Shield" && <Numeric label="Shield step (mm)" min={shieldRoom.top} max={Math.max(shieldRoom.top, height - shieldRoom.bottom)}
          value={args.shieldStep ?? initialBoard.shieldStep} update={shieldStep => onChange({ shieldStep })} />}
      </div>
    </div>
    <div className="board-work">
      <div className="board-stage" ref={stage}>
        {!profile && <p role="alert">Enter positive board dimensions and a radius of zero or more.</p>}
        {profile && px > 0 && <div className="actual-board" style={{ width: width * px, height: height * px }}>
          <PCB profile={profile} pxPerMm={px} name="Board outline and openings" />
          {guides && hole && within && <>
            <div className="board-guide" style={{ width: hole.x * px, height: hole.y * px }}>
              <span>{round(hole.x)} mm</span><span>{round(hole.y)} mm</span>
            </div>
            <div className="board-origin">0, 0</div>
          </>}
          {holes.map((item, i) => <button key={i} className="hole-handle" aria-label={"Move opening " + (i + 1)} aria-describedby={placementHelp}
            aria-pressed={i === active} title={"Opening " + (i + 1) + ", " + item.kind}
            style={{ left: item.x * px, top: item.y * px, width: Math.max(24, Math.min(42, item.size * px + 4)) }}
            onClick={() => select(i)}
            onPointerDown={e => {
              select(i)
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={e => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
              const rect = e.currentTarget.parentElement!.getBoundingClientRect()
              change(i, { x: round((e.clientX - rect.left) / px), y: round((e.clientY - rect.top) / px) })
            }}
            onKeyDown={event => {
              const step = event.shiftKey ? .1 : 1
              const moves: Record<string, [number, number]> = { ArrowUp: [0, -step], ArrowDown: [0, step], ArrowRight: [step, 0], ArrowLeft: [-step, 0] }
              const delta = moves[event.key]
              if (delta) {
                event.preventDefault()
                select(i)
                change(i, { x: round(item.x + delta[0]), y: round(item.y + delta[1]) })
              }
            }} />)}
        </div>}
      </div>
      <div className="board-inspector" role="group" aria-label="Opening settings">
        <div className="board-count">
          <strong>Openings ({holes.length})</strong>
          <button disabled={!valid} onClick={add} aria-label="Add opening"><Plus size={15} />Add</button>
        </div>
        {fixed > 0 && <p>Plus {fixed} fixed by the outline.</p>}
        {hole ? <>
          <div className="board-pick">
            <select aria-label="Edit opening" value={active} onChange={e => select(+e.target.value)}>
              {holes.map((item, i) => <option key={i} value={i}>{i + 1}. {item.kind}</option>)}
            </select>
            <button onClick={remove} title="Remove opening" aria-label="Remove opening"><Trash2 size={15} /></button>
          </div>
          <label>Type<select aria-label="Type" value={hole.kind} onChange={event => {
            const kind = event.target.value as OpeningKind
            adjust(cut(kind, hole.x, hole.y, hole.size, { angle: canRotate ? hole.angle : 0 }))
          }}>{openingKinds.map(k => <option key={k}>{k}</option>)}</select></label>
          <div className="board-dims" key={active}>
            <Numeric label="X (mm)" value={hole.x} update={x => adjust({ x })} />
            <Numeric label="Y (mm)" value={hole.y} update={y => adjust({ y })} />
            <Numeric label={(slot ? "Width" : window || routes.has(hole.kind) ? "Size" : "Diameter") + " (mm)"} value={hole.size} min={Number.MIN_VALUE}
              update={size => adjust({ size, length: Math.max(size, hole.length) })} />
            {(slot || window) && <Numeric label="Length (mm)" value={hole.length} min={hole.size} update={length => adjust({ length })} />}
            {canRotate && <Numeric label="Angle (°)" value={hole.angle} update={angle => adjust({ angle })} />}
          </div>
          <p>{within ? message(hole) : "Centre outside the board bounds. Change X or Y to bring it back."}</p>
        </> : <p>Add an opening, then drag it or enter its centre coordinates.</p>}
      </div>
    </div>
    <div className="board-footer">
      <span id={placementHelp}>Drag an opening, use the arrow keys or enter X and Y from the top left.</span>
      <label><input type="checkbox" checked={guides} onChange={e => show(e.target.checked)} />Guides</label>
    </div>
  </div>
}
