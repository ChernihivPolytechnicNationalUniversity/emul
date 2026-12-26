import { BookLink } from "./BookLink"
import { useLayoutEffect, useRef, useState } from "react"
import { IC_STYLE } from "@/schematic/ic-symbol"
import { GRID } from "@/schematic/grid"
import { PIN_LABEL_CELLS } from "@/components/field/pin-label"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"

const ui = [
  ["Button", <Button key="button">Run</Button>],
  ["Input label", <Label key="label">Reference voltage</Label>],
  ["Small button", <Button key="small" size="sm" variant="outline">Reset</Button>],
  ["Caption", <span key="caption" className="text-xs text-muted-foreground">Current through R1</span>],
  ["Readout", <span key="readout" className="font-mono text-xs tabular-nums">3.30 V</span>],
] as const

const roles = [
  ["IC title", "74HC595", IC_STYLE.title, "sans"],
  ["IC subtitle", "Shift register", IC_STYLE.subtitle, "sans"],
  ["Reference", "U1", IC_STYLE.ref, "sans"],
  ["Pin label", "SPI1_MOSI", PIN_LABEL_CELLS, "mono"],
  ["Package number", "14", IC_STYLE.number, "mono"],
] as const

function Specimen({ item }: { item: typeof ui[number] }) {
  const node = useRef<HTMLTableCellElement>(null)
  const [info, set] = useState<string[]>([])
  useLayoutEffect(() => {
    const sample = node.current!.firstElementChild!
    const read = () => {
      const style = getComputedStyle(sample)
      set([style.fontFamily.split(",")[0].replaceAll('"', ""), style.fontWeight, style.fontSize, style.lineHeight])
    }
    read()
    const observer = new ResizeObserver(read)
    observer.observe(sample)
    return () => observer.disconnect()
  }, [])
  return <tr><th scope="row">{item[0]}</th><td ref={node} inert>{item[1]}</td>{info.map((value, index) => <td key={index}>{value}</td>)}</tr>
}

export function Typography() {
  const [zoom, set] = useState(150)
  return <article className="ref-page sb-unstyled">
    <h1>Typography</h1>
    <p className="ref-intro">Use Geist for interface text and a monospace face for signals, addresses and values.</p>
    <section>
      <h2>Interface</h2>
      <p>The browser measures each sample in CSS pixels. The mono font depends on the operating system.</p>
      <div className="ref-scroll">
        <table className="ref-table">
          <thead><tr><th>Role</th><th>Example</th><th>Family</th><th>Weight</th><th>Size</th><th>Line height</th></tr></thead>
          <tbody>{ui.map(item => <Specimen key={item[0]} item={item} />)}</tbody>
        </table>
      </div>
    </section>
    <section>
      <div className="ref-heading">
        <h2>Field</h2>
        <label>Field zoom <select className="ref-select" value={zoom} onChange={e => set(+e.target.value)}>
          {[50, 100, 150, 200, 300].map(n => <option key={n} value={n}>{n}%</option>)}
        </select></label>
      </div>
      <p>One grid cell spans {GRID} px at 100%. These are nominal sizes before the renderer fits labels to the available space.</p>
      <div className="ref-scroll">
        <table className="ref-table">
          <thead><tr><th>Role</th><th>Example</th><th>Family</th><th>Cells</th><th>At {zoom}%</th></tr></thead>
          <tbody>{roles.map(([role, text, cells, family]) => {
            const size = cells * GRID * zoom / 100
            return <tr key={role}><th scope="row">{role}</th>
              <td><span style={{ fontFamily: "var(--font-" + family + ")", fontSize: size, whiteSpace: "nowrap" }}>{text}</span></td>
              <td><code>--font-{family}</code></td><td>{cells}</td><td>{+size.toFixed(2)}px</td>
            </tr>
          })}</tbody>
        </table>
      </div>
    </section>
    <section>
      <h2>Usage</h2>
      <dl>
        <div><dt>Readouts</dt><dd>Use tabular figures for changing values so neighbouring digits stay aligned.</dd></div>
        <div><dt>Pin names</dt><dd>Keep names inside the board outline. Allow room for a long signal locally and keep the other labels at their usual size.</dd></div>
      </dl>
      <nav><BookLink path="/story/field-contacts-pinheader--printed-labels">Tables and ranges</BookLink>
        <BookLink path="/story/field-symbols-icsymbol--wired">Wired IC</BookLink></nav>
    </section>
  </article>
}
