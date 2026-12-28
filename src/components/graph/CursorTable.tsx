import { useThemeName } from "@/components/field/field-palette"
import { cn } from "@/lib/utils"
import { formatSI } from "@/sim/units"
import { axisWriter, readingText, rise, valueAt } from "./curve-math"
import type { GraphStore } from "./graph-store"
import { lineInk, type Line } from "./paint"

/** The curves at the two cursors, and between them. */
export function CursorTable({ store, lines, cursors: [a, b] }: { store: GraphStore; lines: readonly Line[]; cursors: readonly [number, number] }) {
  const theme = useThemeName()
  const { axis } = store
  const { end, span } = store.look.view ?? { end: axis.to, span: axis.to - axis.from }
  const place = axisWriter(axis, end - span, end, 1000)
  const cell = "py-0.5 pl-3 text-right whitespace-nowrap"
  /** What else the distance says: a frequency of a time, how many times one frequency is the other. */
  const [says, distance] = axis.unit === "s" ? ["1 / (B − A)", a === b ? "" : formatSI(1 / Math.abs(b - a), "Hz", 3)] : axis.log ? ["B / A", `×${Number((10 ** (b - a)).toPrecision(4))}`] : ["", ""]
  return (
    <div className="max-h-1/2 shrink-0 overflow-auto border-t px-2 py-1.5 @2xl:max-h-none @2xl:border-t-0 @2xl:border-l">
      <table className="w-full text-[0.6875rem] tabular-nums">
        <thead className="text-muted-foreground">
          <tr>
            <td />
            <th className={cn(cell, "font-medium")}>A</th>
            <th className={cn(cell, "font-medium")}>B</th>
            <th className={cn(cell, "font-medium")}>B − A</th>
          </tr>
        </thead>
        <tbody>
          <tr className={cn(!says && "border-b")}>
            <th className="max-w-40 truncate py-0.5 text-left font-normal text-muted-foreground">{axis.name}</th>
            <td className={cell}>{place.at(a)}</td>
            <td className={cell}>{place.at(b)}</td>
            <td className={cell}>{place.apart(a, b)}</td>
          </tr>
          {says && (
            <tr className="border-b">
              <th className="py-0.5 text-left font-normal text-muted-foreground">{says}</th>
              <td />
              <td />
              <td className={cell}>{distance}</td>
            </tr>
          )}
          {lines.map((l) => {
            const at = valueAt(l.curve, a)
            const bt = valueAt(l.curve, b)
            const write = (v: number | null) => (v === null ? "–" : readingText(v, l.unit))
            return (
              <tr key={l.id}>
                <th className="py-0.5 text-left font-normal">
                  <span className="flex items-center gap-1.5">
                    <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: lineInk(l.color, theme !== "dark") }} />
                    <span className="max-w-36 truncate font-mono text-muted-foreground">{l.name}</span>
                    {l.unit === "°" && <span className="text-muted-foreground"> phase</span>}
                  </span>
                </th>
                <td className={cell}>{write(at)}</td>
                <td className={cell}>{write(bt)}</td>
                <td className={cell}>{write(at === null || bt === null ? null : rise(at, bt, l.unit))}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
