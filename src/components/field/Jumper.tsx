import { CENTRED } from "./text-baseline"
import { type Tier } from "@/schematic/detail"
import { POST_NAME_MM, jumperExtent, jumperLayout, jumperPatterns, postLegends, toggleJumper, type JumperPattern, type PostLabels } from "@/schematic/jumper"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { PartLabel } from "./PartLabel"
import type { PinDef } from "@/schematic/types"
import { Pin } from "./Pin"

export type JumperProps = {
  pattern: JumperPattern
  value: readonly number[]
  name?: string
  tier: Tier
  onChange?: (positions: number[]) => void
  pitch?: number
  angle?: number
  mirror?: boolean
  label?: PartLabelSpec
  postLabels?: PostLabels
  postLabelSize?: number
  viewRotation?: number
  viewMirror?: boolean
  contacts?: Readonly<Record<number, Pick<PinDef, "id" | "kind">>>
  selected?: string
  onSelect?: (id?: string) => void
}

const CAP_OVERHANG = .435

const metal = "color-mix(in oklch, var(--foreground) 10%, var(--secondary))"
const body = "color-mix(in oklch, var(--foreground) 76%, var(--card))"
const shell = "M-.775 -.43H-.28C-.12 -.43 -.12 -.33 0 -.33S.12 -.43 .28 -.43H.775Q.935 -.43 .935 -.27V.27Q.935 .43 .775 .43H.28C.12 .43 .12 .33 0 .33S-.12 .43 -.28 .43H-.775Q-.935 .43 -.935 .27V-.27Q-.935 -.43 -.775 -.43Z"

export function Jumper({ pattern, value: fitted, tier, name = "", pitch = 2.54, angle = 0, contacts, selected, onSelect, onChange, mirror, label, postLabels, postLabelSize = POST_NAME_MM, viewRotation = 0, viewMirror = false }: JumperProps) {
  const { posts, pairs } = jumperLayout(pattern, fitted, pitch)
  const full = tier === "full"
  const tiny = tier === "silhouette"
  const { choices } = jumperPatterns[pattern]
  const names = tiny || !postLabels ? [] : postLegends(pattern, postLabels, pitch, postLabelSize, mirror, angle, { turn: viewRotation, mirror: viewMirror })
  const { width, height } = jumperExtent(pattern, pitch, postLabels, postLabelSize)
  const print = full && label ? partLayout(width, height, angle, label).print : null
  const covered = new Set<number>(pairs.flat())
  return <>
    <g data-jumper={pattern} data-tier={tier} transform={`rotate(${angle}) scale(${mirror ? -pitch : pitch} ${pitch})`} fill="var(--foreground)">
      {pairs.map(([a, b]) => {
        const p = posts[a - 1], q = posts[b - 1]
        const x = (p.x + q.x) / (2 * pitch), y = (p.y + q.y) / (2 * pitch)
        return <g key={a} data-shunt={a + "-" + b} transform={`translate(${x} ${y}) rotate(${p.x === q.x ? 90 : 0})`}>
          {tiny ? <rect x={-.93} y={-.42} width={1.86} height={.84} rx={.17} /> : <path d={shell} fill={body} />}
          {full && <>
            <rect x={-.5} y={-.175} width={1} height={.35} rx={.05} />
            <rect x={-.5} y={-.0475} width={1} height={.095} rx={.03} fill="var(--muted-foreground)" />
          </>}
        </g>
      })}
      {posts.map(({ x, y }, i) => {
        const number = i + 1
        const fitted = covered.has(number)
        if (fitted && tiny) return null
        const contact = !fitted && contacts?.[number]
        const tip = fitted ? .275 : .32
        return <g key={number} data-post={number} transform={`translate(${x / pitch} ${y / pitch})`}>
          {!fitted && !tiny && <rect x={-.38} y={-.38} width={.76} height={.76} rx={.16}
            fill="var(--secondary)" stroke="var(--muted-foreground)" vectorEffect="non-scaling-stroke" />}
          {!contact && <>
            {full && <rect x={-.24} y={-.24} width={.48} height={.48} rx={.08} fill={fitted ? "var(--foreground)" : metal} />}
            <rect x={-tip / 2} y={-tip / 2} width={tip} height={tip} rx={.055} fill={fitted ? metal : "var(--foreground)"} />
          </>}
        </g>
      })}
      {onChange && choices.map(([a, b], i) => {
        const position = i + 1
        const on = fitted.includes(position)
        const trim = (post: number) => {
          if (on) return .5 - CAP_OVERHANG
          if (covered.has(post)) return .5 + CAP_OVERHANG
          return choices.some(([p, q], j) => j !== i && (p === post || q === post)) ? .5 : 0
        }
        const start = trim(a)
        const length = 2 - start - trim(b)
        const p = posts[a - 1]
        const toggle = () => {
          if (!on && selected && (contacts?.[a]?.id === selected || contacts?.[b]?.id === selected)) onSelect?.()
          onChange(toggleJumper(pattern, fitted, position))
        }
        const column = postLabels?.[b - 1] ? undefined : postLabels?.[a - 1]
        const action = column ?? "Posts " + a + "–" + b
        return <g key={a + "-" + b} transform={`translate(${p.x / pitch} ${p.y / pitch}) rotate(${posts[b - 1].x === p.x ? 90 : 0})`}>
          <rect role="button" tabIndex={0} aria-pressed={on} aria-label={[action, name || label?.text].filter(Boolean).join(", ")}
            x={start - .5} y={-.5} width={length} height={1} rx={.09} fill="transparent"
            className="peer cursor-pointer touch-manipulation outline-none"
            onPointerDown={event => event.stopPropagation()}
            onClick={event => {
              event.stopPropagation()
              toggle()
            }}
            onKeyDown={event => {
              if (event.key !== "Enter" && event.key !== " ") return
              event.preventDefault()
              event.stopPropagation()
              if (!event.repeat) toggle()
            }}>
            <title>{on ? "Remove cap" : "Fit cap on " + (column ?? "posts " + a + "–" + b)}</title>
          </rect>
          <path data-cap-outline="" d={shell} transform="translate(.5 0)" fill="none" stroke="var(--foreground)"
            strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none"
            className="opacity-0 peer-hover:opacity-100 peer-focus-visible:opacity-100" />
        </g>
      })}
      {posts.map(({ x, y }, i) => {
        const contact = !covered.has(i + 1) && contacts?.[i + 1]
        if (!contact) return null
        const active = contact.id === selected
        const pick = onSelect && (() => onSelect(active ? undefined : contact.id))
        return <g key={i} transform={`translate(${x / pitch} ${y / pitch})`}>
          <g data-pin={contact.id} role={pick ? "button" : undefined} aria-label={contact.id}
            tabIndex={pick ? 0 : undefined} aria-pressed={pick ? active : undefined} onClick={pick}
            className={pick ? "group/pin cursor-pointer outline-none" : undefined}
            onKeyDown={pick && (event => {
              if (event.key !== "Enter" && event.key !== " ") return
              event.preventDefault()
              if (!event.repeat) pick()
            })}>
            <Pin kind={contact.kind} x={0} y={0} grid={1} switchContact selected={pick ? active : undefined} />
          </g>
        </g>
      })}
    </g>
    {names.length > 0 && <g transform={`rotate(${angle})`} pointerEvents="none">
      {names.map(({ post, text, x, y, anchor, size, angle: turn }) =>
        <text key={post} data-post-label={post} className="fill-foreground font-mono" textAnchor={anchor} dy={CENTRED}
          transform={`translate(${x} ${y}) rotate(${turn})`} fontSize={size}>{text}</text>)}
    </g>}
    <PartLabel print={print} />
  </>
}
