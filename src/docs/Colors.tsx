import { BookLink } from "./BookLink"
import { useLayoutEffect, useRef, useState } from "react"
import { WIRE_COLORS, wireColorVar, wireFlowVar } from "@/schematic/wire-colors"

type Pair = { role: string; ink: string; surface: string; wire?: boolean }
const surface = (role: string, fill: string, ink = fill + "-foreground") => ({ role, ink, surface: fill })
const sets: Record<string, Pair[]> = {
  Text: [
    surface("Body text", "background", "foreground"), surface("Board labels", "card"),
    surface("Menus", "popover"), surface("Primary action", "primary"), surface("Secondary action", "secondary"),
    surface("Caption", "background", "muted-foreground"), surface("Caption on muted fill", "muted"),
    surface("Active menu item", "accent"), surface("Side panel", "sidebar"), surface("Active panel item", "sidebar-accent"),
    surface("Error text", "background", "destructive"), surface("Destructive action", "destructive-fill", "destructive-text"),
  ],
  Interface: [
    surface("Divider", "background", "border"), surface("Input outline", "background", "input"),
    surface("Focus ring", "background", "ring"), surface("Sidebar focus", "sidebar", "sidebar-ring"),
    surface("Sidebar divider", "sidebar", "sidebar-border"), surface("Warning", "background", "warning"),
    surface("Conflict", "background", "conflict"),
  ],
  Field: [
    surface("Power pin", "card", "pin-power"), surface("Ground pin", "card", "pin-ground"),
    surface("Analog pin", "card", "pin-analog"), surface("NC cross", "background", "pin-nc"),
    surface("Digital centre", "card", "background"), surface("Board outline", "background", "border"),
    surface("Selected outline", "background", "selection"), surface("Selection feather", "background", "selection-feather"),
  ],
  Wires: WIRE_COLORS.map(key => ({ role: key, ink: wireColorVar(key).slice(6, -1), surface: wireFlowVar(key).slice(6, -1), wire: true })),
}

function luminance(pixel: Uint8ClampedArray) {
  const [r, g, b] = Array.from(pixel.slice(0, 3), channel => {
    const value = channel / 255
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4
  })
  return .2126 * r + .7152 * g + .0722 * b
}

function readPair(el: HTMLElement) {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext("2d")!
  const style = getComputedStyle(el)
  function paint(colour: string) {
    ctx.fillStyle = colour
    ctx.fillRect(0, 0, 1, 1)
    const data = ctx.getImageData(0, 0, 1, 1).data
    const hex = "#" + Array.from(data.slice(0, 3), n => n.toString(16).padStart(2, "0")).join("")
    return { hex, level: luminance(data) }
  }
  paint(style.getPropertyValue("--background"))
  const bg = paint(style.backgroundColor)
  const fg = paint(style.color)
  const ratio = (Math.max(bg.level, fg.level) + .05) / (Math.min(bg.level, fg.level) + .05)
  return { ratio, fg: fg.hex, bg: bg.hex }
}

function Swatch({ pair, mode, text }: { pair: Pair; mode: string; text: boolean }) {
  const sample = useRef<HTMLSpanElement>(null)
  const [data, set] = useState<ReturnType<typeof readPair>>()
  const light = mode === "light"
  const fill = pair.surface === "destructive-fill" ? "color-mix(in oklab, var(--destructive) " + (light ? 10 : 20) + "%, transparent)" : "var(--" + pair.surface + ")"
  useLayoutEffect(() => { set(readPair(sample.current!)) }, [mode, pair])
  return <div className="ref-colour">
    <div className={light ? "ref-swatch" : "ref-swatch dark"} data-palette={mode}>
      <span ref={sample} style={{ color: "var(--" + pair.ink + ")", backgroundColor: fill }}>
        {pair.wire ? <svg width="62" height="24" aria-hidden="true">
          <rect width="62" height="24" fill="var(--background)" />
          <path stroke="currentColor" strokeWidth="5" d="M0 12H62" />
          <path stroke={fill} strokeDasharray="6 5" strokeWidth="3" d="M0 12H62" />
        </svg> : text ? "Aa" : <i />}
      </span>
    </div>
    {data && <div className="ref-values">
      <code>{data.fg}</code>
      <code>{data.bg}</code>
      {text && <span data-low={data.ratio < 4.5}>{data.ratio.toFixed(2)}∶1{data.ratio < 4.5 ? "  Below AA" : ""}</span>}
    </div>}
  </div>
}

export function Colors() {
  const [group, choose] = useState("Text")
  const text = group === "Text"
  return <article className="ref-page sb-unstyled">
    <h1>Colors</h1>
    <p className="ref-intro">Choose a token by its role. Use the same token in both themes.</p>
    <section>
      <div className="ref-heading">
        <h2>Token pairs</h2>
        <div role="group" aria-label="Colour roles">{Object.keys(sets).map(name =>
          <button key={name} aria-pressed={group === name} onClick={() => choose(name)}>{name}</button>)}</div>
      </div>
      <p>{text ? "Each pair lists text first, then its surface. The enlarged samples show how the colours look. The ratios use the 4.5∶1 threshold for normal text." :
        group === "Wires" ? "Each row pairs the wire colour with its moving current marks." : "Each row pairs a mark with its background. Check contrast where the mark conveys information."}</p>
      <table className="ref-table colour-table">
        <thead><tr><th>Role</th><th>Tokens</th><th>Light</th><th>Dark</th></tr></thead>
        <tbody>{sets[group].map(pair => <tr key={pair.role}>
          <th scope="row">{pair.role}</th>
          <td><code>--{pair.ink}</code><code>{pair.surface === "destructive-fill" ? "10% light / 20% dark" : "--" + pair.surface}</code></td>
          {["light", "dark"].map(mode => <td key={mode}><Swatch pair={pair} mode={mode} text={text} /></td>)}
        </tr>)}</tbody>
      </table>
    </section>
    <section>
      <h2>Usage</h2>
      <dl>
        <div><dt>Theme</dt><dd>Use the CSS variables in <code>src/index.css</code>. These previews show the resulting sRGB colours after blending over the theme background.</dd></div>
        <div><dt>Contrast</dt><dd>Ratios use 8-bit sRGB samples. Test actual text and required visual cues against the colours next to them. Decorative lines have no blanket minimum.</dd></div>
      </dl>
      <nav><BookLink path="/story/field-contacts-pin--electrical-roles">Pin roles</BookLink>
        <BookLink path="/story/field-boards-pcb--selection">Board selection</BookLink>
        <a href="https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum" target="_blank" rel="noreferrer">Text contrast</a>
        <a href="https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast" target="_blank" rel="noreferrer">Non-text contrast</a></nav>
    </section>
  </article>
}
