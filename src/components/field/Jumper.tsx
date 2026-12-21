import { jumperLayout, jumperLegends, jumperPatterns, toggleJumper, type JumperLegends, type JumperPattern, type JumperTier } from "@/schematic/jumper"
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
  contacts?: Readonly<Record<number, Pick<PinDef, "id" | "kind">>>
}

const metal = "color-mix(in oklch, var(--foreground) 10%, var(--secondary))"
const body = "color-mix(in oklch, var(--foreground) 76%, var(--card))"
const shell = "M-.775 -.43H-.28C-.12 -.43 -.12 -.33 0 -.33S.12 -.43 .28 -.43H.775Q.935 -.43 .935 -.27V.27Q.935 .43 .775 .43H.28C.12 .43 .12 .33 0 .33S-.12 .43 -.28 .43H-.775Q-.935 .43 -.935 .27V-.27Q-.935 -.43 -.775 -.43Z"

export function Jumper({ pattern, fitted, tier, pitch = 2.54, angle = 0, contacts, onChange, mirror, label, legends }: JumperProps) {
  const { posts, pairs } = jumperLayout(pattern, fitted, pitch)
  const full = tier === "full"
  const tiny = tier === "silhouette"
  const { choices, columns, rows } = jumperPatterns[pattern]
  const print = full && label ? partLayout(columns * pitch, rows * pitch, angle, label).print : null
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
          {contact ? <g data-pin={contact.id}><Pin kind={contact.kind} x={0} y={0} grid={1} switchContact /></g> : <>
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
        const toggle = () => onChange(toggleJumper(pattern, fitted, position))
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
    <PartLabel print={print} />
  </>
}
