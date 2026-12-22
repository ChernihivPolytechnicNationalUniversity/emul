import { soonBounds, soonLayout, type SoonArea, type SoonColor, type SoonShape } from "../../schematic/soon"

export type SoonSockets = { columns: number; rows: number; inset: number; depth?: number }
export type SoonProps = SoonArea & { sockets?: SoonSockets; assembly?: boolean; accessibleName?: string }

type Layout = ReturnType<typeof soonLayout>
const ink = "var(--foreground)"
const paper = "var(--card)"
const dark = "var(--color-neutral-950)"
const light = "var(--color-neutral-50)"
const shades = {
  Black: { fill: dark, text: light },
  "Dark grey": { fill: "var(--color-neutral-700)", text: light },
  Grey: { fill: "var(--color-neutral-400)", text: dark },
  "Light grey": { fill: "var(--color-neutral-300)", text: dark },
} satisfies Record<SoonColor, { fill: string; text: string }>
const boardTones = {
  Black: "color-mix(in oklch, var(--foreground) 44%, var(--secondary))",
  "Dark grey": "color-mix(in oklch, var(--foreground) 22%, var(--secondary))",
  Grey: "var(--border)",
  "Light grey": "var(--secondary)",
} satisfies Record<SoonColor,string>
const hairline = { vectorEffect: "non-scaling-stroke", strokeWidth: 1 } as const

function edge(color: SoonColor, blur: number) {
  return color === "Black" ? { stroke: "color-mix(in oklch, var(--foreground) 45%, transparent)", strokeWidth: blur } : {}
}

function Figure({ shape, layout, assembly }: { shape: SoonShape; layout: Layout; assembly?: boolean }) {
  const { w, h } = soonBounds(layout)
  const x1 = (shape.x1 / 100 - .5) * w, y1 = (shape.y1 / 100 - .5) * h
  const x2 = (shape.x2 / 100 - .5) * w, y2 = (shape.y2 / 100 - .5) * h
  const color = shape.color ?? layout.color
  const width = Math.abs(x2 - x1), height = Math.abs(y2 - y1)
  const mark = { "data-figure": shape.kind, "data-blur": color }
  const fill = assembly ? boardTones[color] : shades[color].fill
  const outline = assembly ? { stroke: "var(--border)", strokeWidth: layout.blur*.6 } : edge(color,layout.blur)
  if (shape.kind === "Line") return <line {...mark} x1={x1} y1={y1} x2={x2} y2={y2}
    stroke={fill} strokeLinecap="round" strokeWidth={layout.blur * 2} />
  if (shape.kind === "Ellipse") return <ellipse {...mark} cx={(x1 + x2) / 2} cy={(y1 + y2) / 2} rx={width / 2} ry={height / 2} fill={fill} {...outline} />
  return <rect {...mark} x={Math.min(x1, x2)} y={Math.min(y1, y2)} width={width} height={height}
    rx={Math.min(width * .14, height * .14, .8)} fill={fill} {...outline} />
}

function Sockets({ layout, sockets }: { layout: Layout; sockets: SoonSockets }) {
  const { columns,rows,inset,depth = 1 } = sockets
  if (![columns,rows].every(n => Number.isInteger(n) && n > 0 && n <= 40) || columns*rows > 80 ||
    !(inset >= 0 && inset < .5 && depth > 0 && depth <= 1)) return null
  const { w,h } = soonBounds(layout)
  const dx = w*(1-2*inset)/columns, dy = h*(depth-2*inset)/rows
  if (dy <= 0) return null
  const step = Math.min(dx,dy)
  const r = step*.2
  const holes = Array.from({ length:columns*rows },(_,i) => {
    const x = (i%columns-(columns-1)/2)*dx
    const y = (Math.floor(i/columns)-(rows-1)/2)*dy
    return `M${x-r} ${y}a${r} ${r} 0 1 0 ${2*r} 0a${r} ${r} 0 1 0 ${-2*r} 0`
  }).join("")
  return <path data-sockets={columns*rows} d={holes} fill="var(--background)" stroke={ink} strokeOpacity={.6} strokeWidth={step*.095} />
}

function Area({ layout, sockets, assembly }: { layout: Layout; sockets?: SoonSockets; assembly?: boolean }) {
  const { width, height, angle, color, blur, shapes } = layout
  const { w, h } = soonBounds(layout)
  return <g transform={`rotate(${angle})`} filter={`blur(${blur}px)`} clipPath="inset(0) fill-box">
    <rect data-footprint="" x={-width / 2} y={-height / 2} width={width} height={height} fill="none" />
    {shapes.length ? shapes.map((shape, i) => <Figure key={i} {...{ shape, layout, assembly }} />) :
      <rect data-blur={color} x={-w / 2} y={-h / 2} width={w} height={h} rx={Math.min(w * .14, h * .14, .8)}
        fill={shades[color].fill} {...edge(color, blur)} />}
    {sockets && <Sockets layout={layout} sockets={sockets} />}
  </g>
}

function Clock({ x, y, size, px }: { x: number; y: number; size: number; px: number }) {
  const r = size / 2
  return <g data-clock="" transform={`translate(${x} ${y})`} fill="none" stroke={ink}
    strokeWidth={Math.min(2, Math.max(1.25, size * px / 10))} strokeLinecap="round" strokeLinejoin="round">
    <circle r={r} vectorEffect="non-scaling-stroke" />
    <path d={`M0 ${-r * .6}V0L${r * .4} ${r * .2}`} vectorEffect="non-scaling-stroke" />
  </g>
}

function Content({ layout }: { layout: Layout }) {
  const { caption, span, depth, status, font, icon, px, tier } = layout
  if (tier === "silhouette" || Math.min(span, depth) * px < 6) return null
  if (!status) return <>
    <circle r={icon * .68} fill={paper} />
    <Clock x={0} y={0} size={icon} px={px} />
  </>
  const patterned = layout.shapes.length > 0
  const y = caption ? -font * .81 : 0
  const badgeWidth = 5.16 * font
  return <g textAnchor="middle" dominantBaseline="central" fill={ink} fontSize={font}>
    <rect data-badge="" x={-badgeWidth / 2} y={y - font} width={badgeWidth} height={2*font} rx={font} fill={paper} stroke="var(--border)" {...hairline} />
    <Clock x={-font * 1.4} y={y} size={font * 1.02} px={px} />
    <text x={font * .68} y={y} fontFamily="var(--font-sans)" fontWeight={500}>soon</text>
    {caption && <text data-caption="" y={font * 1.04} fill={patterned ? ink : shades[layout.color].text}
      stroke={patterned ? paper : shades[layout.color].fill} strokeWidth={font * (patterned ? .32 : .18)} paintOrder="stroke" fontFamily="var(--font-mono)" textLength={Array.from(caption).length * .61 * font}
      lengthAdjust="spacingAndGlyphs">{caption}</text>}
  </g>
}

export function Soon({ sockets, assembly, accessibleName, ...area }: SoonProps) {
  const layout = soonLayout(area)
  if (assembly) {
    layout.blur = Math.min(layout.blur,sockets ? .19 : .32,Math.min(layout.width,layout.height)/14)
    layout.inset = layout.blur*1.5
    layout.icon = Math.min(layout.icon,Math.min(layout.span,layout.depth)*.4)
  }
  const name = accessibleName?.trim() || layout.label
  const title = name ? name + ", drawing pending" : "Drawing pending"
  return <g data-soon="Clock" data-tier={layout.tier} role="img" aria-label={title}>
    <Area layout={layout} sockets={sockets} assembly={assembly} />
    <Content layout={layout} />
  </g>
}
