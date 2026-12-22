import { jumperLayout, jumperLegends, jumperPatterns, selectorLegends, selectorWidth, toggleJumper,
  type JumperLegends, type JumperPattern, type JumperTier, type SelectorLabels } from "@/schematic/jumper"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { PartLabel } from "./PartLabel"
import type { PinDef } from "@/schematic/types"
import { Pin } from "./Pin"

export type JumperProps = {
  pattern: JumperPattern
  fitted: readonly number[]
  tier: JumperTier
  onChange?: (positions: number[]) => void
  pitch?: number
  angle?: number
  mirror?: boolean
  label?: PartLabelSpec
  legends?: JumperLegends
  pairLabels?: { left: string; right: string; title?: string }
  selector?: SelectorLabels
  boardRotation?: number
  contacts?: Readonly<Record<number, Pick<PinDef, "id" | "kind">>>
  selected?: string
  onSelect?: (id?: string) => void
}

const metal = "color-mix(in oklch, var(--foreground) 10%, var(--secondary))"
const body = "color-mix(in oklch, var(--foreground) 76%, var(--card))"
const shell = "M-.775 -.43H-.28C-.12 -.43 -.12 -.33 0 -.33S.12 -.43 .28 -.43H.775Q.935 -.43 .935 -.27V.27Q.935 .43 .775 .43H.28C.12 .43 .12 .33 0 .33S-.12 .43 -.28 .43H-.775Q-.935 .43 -.935 .27V-.27Q-.935 -.43 -.775 -.43Z"

export function Jumper({ pattern, fitted, tier, pitch = 2.54, angle = 0, contacts, selected, onSelect, onChange, mirror, label, legends, pairLabels, selector, boardRotation = 0 }: JumperProps) {
  const { posts, pairs } = jumperLayout(pattern, fitted, pitch)
  const full = tier === "full"
  const tiny = tier === "silhouette"
  const { choices, columns, rows } = jumperPatterns[pattern]
  const signals = pattern === "Dual selector" && !tiny ? selector : undefined
  const width = signals ? selectorWidth(signals,pitch) : columns * pitch
  const print = full && label ? partLayout(width, rows * pitch, angle, label).print : null
  const covered = new Set<number>(pairs.flat())
  return <>
    {pattern === "Pair" && pairLabels && !tiny && <g pointerEvents="none">
      {[pairLabels.left,pairLabels.right,pairLabels.title].map((text,i) => text && <PartLabel key={i}
        print={{ text, side:"bottom", offset:0, gap:0, size:1.1, angle:boardRotation === 180 || boardRotation === 90 ? 180 : 0,
          x:i === 2 ? 0 : (i === 0 ? -1 : 1)*(pitch+.56+text.length*.34),y:i === 2 ? -pitch : 0 }} />)}
    </g>}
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
        const active = contact && contact.id === selected
        const pick = contact && onSelect ? () => onSelect(active ? undefined : contact.id) : undefined
        const tip = fitted ? .275 : .32
        return <g key={number} data-post={number} transform={`translate(${x / pitch} ${y / pitch})`}>
          {!fitted && !tiny && <rect x={-.38} y={-.38} width={.76} height={.76} rx={.16}
            fill="var(--secondary)" stroke="var(--muted-foreground)" vectorEffect="non-scaling-stroke" />}
          {contact ? <g data-pin={contact.id} role={pick ? "button" : undefined} aria-label={contact.id}
            tabIndex={pick ? 0 : undefined} aria-pressed={pick ? active : undefined} onClick={pick}
            className={pick ? "group/pin cursor-pointer outline-none" : undefined}
            onKeyDown={pick && (event => {
              if (event.key !== "Enter" && event.key !== " ") return
              event.preventDefault()
              if (!event.repeat) pick()
            })}>
            <Pin kind={contact.kind} x={0} y={0} grid={1} switchContact selected={pick ? active : undefined} />
          </g> : <>
            {full && <rect x={-.24} y={-.24} width={.48} height={.48} rx={.08} fill={fitted ? "var(--foreground)" : metal} />}
            <rect x={-tip / 2} y={-tip / 2} width={tip} height={tip} rx={.055} fill={fitted ? metal : "var(--foreground)"} />
          </>}
        </g>
      })}
      {onChange && choices.map(([a, b], i) => {
        const position = i + 1
        const on = fitted.includes(position)
        const trim = (post: number) => {
          if (on) return 0
          if (covered.has(post)) return 1
          if (contacts?.[post]) return .8
          return choices.some(([p, q], j) => j !== i && (p === post || q === post)) ? .5 : 0
        }
        const start = trim(a)
        const length = 2 - start - trim(b)
        const p = posts[a - 1]
        const toggle = () => {
          if (!on && selected && (contacts?.[a]?.id === selected || contacts?.[b]?.id === selected)) onSelect?.()
          onChange(toggleJumper(pattern, fitted, position))
        }
        const name = "Posts " + a + "–" + b
        return <g key={a + "-" + b} transform={`translate(${p.x / pitch} ${p.y / pitch}) rotate(${posts[b - 1].x === p.x ? 90 : 0})`}>
          <rect role="button" tabIndex={0} aria-pressed={on} aria-label={name}
            x={start - .5} y={-.5} width={length} height={1} rx={.09} fill="transparent"
            className="peer cursor-pointer touch-manipulation outline-none"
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
            <title>{on ? "Remove cap" : "Fit cap on posts " + a + "–" + b}</title>
          </rect>
          <path data-cap-outline="" d={shell} transform="translate(.5 0)" fill="none" stroke="var(--foreground)"
            strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none"
            className="opacity-0 peer-hover:opacity-100 peer-focus-visible:opacity-100" />
        </g>
      })}
    </g>
    {pattern === "Double" && full && legends && <g transform={`rotate(${angle})`} pointerEvents="none">
      {jumperLegends(legends, pitch, mirror).map(({ text, x, y, anchor, size }, i) =>
        <text key={i} data-post-label="" className="fill-foreground font-mono" textAnchor={anchor} dominantBaseline="central"
          transform={`translate(${x} ${y}) rotate(90)`} fontSize={size}>{text}</text>
      )}
    </g>}
    {signals && <g transform={`rotate(${angle})`} pointerEvents="none">
      {selectorLegends(signals,pitch,mirror,angle+boardRotation).map(({ post, text, x, y, anchor, size, flip }) =>
        <text key={post} data-post-label="" data-selector-post={post} className="fill-foreground font-mono"
          textAnchor={anchor} dominantBaseline="central" fontSize={size}
          transform={`translate(${x} ${y}) rotate(${flip ? 180 : 0})`}>{text}</text>
      )}
    </g>}
    <PartLabel print={print} />
  </>
}
