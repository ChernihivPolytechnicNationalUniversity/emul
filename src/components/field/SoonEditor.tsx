import { useRef, useState, type PointerEvent } from "react"
import { Circle, Copy, Minus, MousePointer2, Plus, Square, Trash2, Undo2 } from "lucide-react"
import { useElementSize } from "@/hooks/use-element-size"
import { SOON_SHAPE_LIMIT, soonBounds, soonColors, soonLayout, soonShapes, type SoonArea, type SoonShape } from "@/schematic/soon"
import { Soon } from "./Soon"
import { moveShape, stamp, type SoonGesture } from "./soon-gesture"
import { useSoonDrag } from "./use-soon-drag"
import "./board-editor.css"
import "./soon-editor.css"

type Kind = SoonShape["kind"]
type EditorProps = Omit<SoonArea, "pxPerMm" | "tier" | "shapes"> & {
  initialShapes?: readonly SoonShape[]
  onChange: (shapes: SoonShape[]) => void
}

const tools = { Select: MousePointer2, Rectangle: Square, Ellipse: Circle, Line: Minus }
const keys = ["x1", "y1", "x2", "y2"] as const

function ShapeGuides({ shape, index, u, v, px, angle }: {
  shape: SoonShape
  index: number
  u: (n: number) => number
  v: (n: number) => number
  px: number
  angle: number
}) {
  const x1 = u(shape.x1), y1 = v(shape.y1), x2 = u(shape.x2), y2 = v(shape.y2)
  const width = Math.abs(x2 - x1), height = Math.abs(y2 - y1)
  const hit = Math.min(12 / px, Math.hypot(width, height) / 3)
  const flipped = (x2 - x1) * (y2 - y1) < 0
  const cursor = flipped !== !!(angle % 180) ? "nesw-resize" : "nwse-resize"
  const guide = { vectorEffect: "non-scaling-stroke", pointerEvents: "none" } as const
  const line = shape.kind === "Line"
  return <>
    <g stroke="var(--foreground)" strokeDasharray="4 3">
      {line ? <line {...guide} x1={x1} y1={y1} x2={x2} y2={y2} /> :
        <rect {...guide} x={Math.min(x1, x2)} y={Math.min(y1, y2)} width={width} height={height} />}
    </g>
    {(["first", "last"] as const).map(handle => <g key={handle} data-index={index} data-handle={handle}
      transform={handle === "first" ? `translate(${x1} ${y1})` : `translate(${x2} ${y2})`} style={{ cursor }}>
      <circle r={hit} />
      <circle r={Math.min(5 / px, hit)} fill="var(--background)" stroke="var(--foreground)" vectorEffect="non-scaling-stroke" />
    </g>)}
  </>
}

function Coordinate({ name, value, update }: { name: string; value: number; update: (value: number) => void }) {
  const [draft, edit] = useState<string>()
  return <label>{name} (%)
    <input type="number" min={0} max={100} step="any" value={draft ?? value}
      onChange={e => {
        edit(e.target.value)
        if (e.target.validity.valid && Number.isFinite(e.target.valueAsNumber)) update(e.target.valueAsNumber)
      }}
      onBlur={() => edit(undefined)}
      onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur() }} />
  </label>
}

export function SoonEditor({ initialShapes, onChange, ...area }: EditorProps) {
  const host = useRef<HTMLDivElement>(null)
  const plane = useRef<SVGGElement>(null)
  const drag = useSoonDrag()
  const [shapes, setShapes] = useState(() => soonShapes(initialShapes))
  const [draft, preview] = useState<SoonShape[]>()
  const [history, remember] = useState<SoonShape[][]>([])
  const [badge, showBadge] = useState(true)
  const [selection, select] = useState(-1)
  const [tool, choose] = useState<Kind | "Select">("Select")
  const size = useElementSize(host)
  const layout = soonLayout({ ...area, pxPerMm: 1 })
  const { angle, span, depth } = layout
  const { w, h } = soonBounds(layout)
  const px = Math.max(.1, Math.min((size.width - 40) / span, (size.height - 40) / depth))
  const items = draft ?? shapes
  const current = items[selection]
  const full = shapes.length >= SOON_SHAPE_LIMIT
  const replace = (index: number, next: SoonShape) => shapes.map((shape, i) => i === index ? next : shape)
  function save(next: SoonShape[]) {
    remember(previous => [...previous, shapes])
    setShapes(next)
    onChange(next)
  }
  function undo() {
    if (!history.length) return
    const previous = history[history.length - 1]
    setShapes(previous)
    onChange(previous)
    remember(previous => previous.slice(0, -1))
    select(Math.min(selection, previous.length - 1))
    choose("Select")
  }
  function change(patch: Partial<SoonShape>) {
    const [next] = soonShapes([{ ...current, ...patch }])
    if (next) save(replace(selection, next))
  }
  function add(shape: SoonShape) {
    if (full) return
    save([...shapes, shape])
    select(shapes.length)
    choose("Select")
  }
  function remove() {
    save(shapes.filter((_, i) => i !== selection))
    select(Math.min(selection, shapes.length - 2))
  }
  function start(event: PointerEvent<SVGSVGElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.active() || !plane.current) return
    event.preventDefault()
    const input = document.activeElement
    if (input instanceof HTMLInputElement && host.current?.parentElement?.contains(input)) input.blur()
    const target = (event.target as Element).closest<SVGElement>("[data-index]")
    const drawing = tool !== "Select" && !full
    const index = drawing ? shapes.length : Number(target?.dataset.index ?? -1)
    select(index)
    if (!drawing && !shapes[index]) return
    const handle = target?.dataset.handle
    const gesture: SoonGesture = drawing ? { mode: "draw", kind: tool } :
      { mode: handle === "first" || handle === "last" ? handle : "move", shape: shapes[index] }
    const changed = (next: SoonShape) => drawing ? [...shapes, next] : replace(index, next)
    drag.begin(event, {
      gesture, plane: plane.current, w, h,
      preview: next => preview(changed(next)),
      commit(next) {
        preview(undefined)
        choose("Select")
        if (drawing || keys.some(key => next[key] !== shapes[index][key])) save(changed(next))
      },
      cancel() {
        preview(undefined)
        select(selection)
      },
    })
  }
  const u = (x: number) => (x / 100 - .5) * w
  const v = (y: number) => (y / 100 - .5) * h
  return <div className="board-editor soon-editor sb-unstyled">
    <div role="group" aria-label="Drawing tools" className="soon-tools">
      {Object.entries(tools).map(([name, Icon]) => <button type="button" key={name} aria-pressed={tool === name}
        disabled={full && name !== "Select"} onClick={() => choose(name as typeof tool)}><Icon size={15} />{name}</button>)}
      <div className="soon-actions">
        <button type="button" disabled={!history.length} onClick={undo}><Undo2 size={15} />Undo</button>
        <button type="button" disabled={!shapes.length} onClick={() => { save([]); select(-1); choose("Select") }}>Clear shapes</button>
      </div>
    </div>
    <div className="board-work">
      <div className="board-stage" ref={host}>
        <svg aria-label="Drawing area" data-tool={tool} width={span * px} height={depth * px}
          viewBox={[-span / 2, -depth / 2, span, depth].join(" ")}
          onPointerDown={start}>
          <Soon {...area} shapes={items} pxPerMm={px} tier={badge ? "full" : "silhouette"} />
          <g ref={plane} transform={`rotate(${angle})`} fill="transparent">
            {items.map(({ kind, x1, y1, x2, y2 }, index) => kind === "Line" ?
              <line key={index} data-index={index} x1={u(x1)} y1={v(y1)} x2={u(x2)} y2={v(y2)}
                stroke="transparent" strokeWidth={Math.max(14 / px, layout.blur * 2)} /> :
              <rect key={index} data-index={index} x={u(Math.min(x1, x2))} y={v(Math.min(y1, y2))}
                width={w * Math.abs(x2 - x1) / 100} height={h * Math.abs(y2 - y1) / 100} />)}
            {current && (tool === "Select" || draft) &&
              <ShapeGuides shape={current} index={selection} {...{ u, v, px, angle }} />}
          </g>
        </svg>
      </div>
      <div className="board-inspector">
        <div className="board-count">
          <strong>Shapes ({items.length})</strong>
          <button type="button" disabled={full} onClick={() => add(stamp(tool === "Select" ? "Rectangle" : tool, { x: 25, y: 30 }))}>
            <Plus size={14} />Add shape
          </button>
        </div>
        <label>Selected shape
          <select value={current ? selection : -1} onChange={e => { select(+e.target.value); choose("Select") }}>
            <option value={-1}>None</option>
            {items.map((item, i) => <option key={i} value={i}>{i + 1}. {item.kind}</option>)}
          </select>
        </label>
        {current && <>
          <label>Shape colour
            <select value={current.color ?? ""} onChange={e => change({ color: e.target.value as SoonShape["color"] })}>
              <option value="">Use area colour</option>
              {soonColors.map(color => <option key={color}>{color}</option>)}
            </select>
          </label>
          <div className="board-dims" key={selection}>
            {keys.map(key => <Coordinate key={key} name={key.toUpperCase()} value={current[key]} update={value => change({ [key]: value })} />)}
          </div>
          <div className="board-pick">
            <button type="button" disabled={full} onClick={() => add(moveShape(current, current.x2 > 90 ? -5 : 5, current.y2 > 90 ? -5 : 5))}><Copy size={14} />Duplicate</button>
            <button type="button" onClick={remove}><Trash2 size={14} />Remove</button>
          </div>
        </>}
        <label className="soon-badge-toggle"><input type="checkbox" checked={badge} onChange={e => showBadge(e.target.checked)} />Show badge</label>
        <p>{full ? `All ${SOON_SHAPE_LIMIT} shapes are in use.` : tool !== "Select" ? "Drag to draw or use Add shape." : current ?
          "Drag to move. Pull an end to resize." :
          "Choose a tool and drag to draw. With no shapes the whole area takes the blur colour."}</p>
      </div>
    </div>
  </div>
}
