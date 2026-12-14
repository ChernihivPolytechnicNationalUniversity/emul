import { XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { JUMPERS, jumperInk, jumpersOn, parseJumpers, withJumperAt } from "@/schematic/jumpers"
import type { ComponentDef, PlacedObject } from "@/schematic/types"
import { WIRE_COLORS, WIRE_COLOR_SHORTCUT, type WireColorKey } from "@/schematic/wire-colors"

const label = (hole: string) => hole.replace("-", "−")

const Swatch = ({ color }: { color: WireColorKey }) => <span aria-hidden className="size-3 shrink-0 rounded-full border border-black/30 dark:border-white/30" style={{ background: jumperInk(color) }} />

/**
 * A breadboard's jumper wires: each with its colour and a way out, and those a shorter size left
 * off the board. They are drawn on the field, hole to hole.
 */
export function JumperList({ def, object, onChange }: { def: ComponentDef; object: PlacedObject; onChange: (jumpers: string) => void }) {
  const text = object.props?.[JUMPERS]
  const on = jumpersOn(def, object.props)
  const off = parseJumpers(text).length - on.length
  if (!on.length && !off) return <p className="text-xs text-muted-foreground">Drag from one hole to another to add a jumper; off the board it becomes a wire.</p>
  return (
    <div className="flex flex-col gap-1">
      {on.map(({ jumper, index }) => (
        <div key={index} data-slot="jumper-row" className="flex items-center gap-2">
          <Select value={jumper.color} items={WIRE_COLORS.map((c) => ({ value: c, label: c }))} onValueChange={(c) => c && onChange(withJumperAt(text, index, { ...jumper, color: c as WireColorKey }))}>
            <SelectTrigger size="sm" aria-label={`Colour of the jumper ${label(jumper.a)} to ${label(jumper.b)}`} className="h-7 w-28 gap-2 px-2">
              <Swatch color={jumper.color} />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WIRE_COLORS.map((c) => (
                <SelectItem key={c} value={c}>
                  <Swatch color={c} />
                  {c}
                  <span className="ml-auto pl-3 text-xs text-muted-foreground tabular-nums">{WIRE_COLOR_SHORTCUT[c]}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="flex-1 text-sm tabular-nums">
            {label(jumper.a)} – {label(jumper.b)}
          </span>
          <Button variant="ghost" size="icon-sm" aria-label={`Take out the jumper ${label(jumper.a)} to ${label(jumper.b)}`} onClick={() => onChange(withJumperAt(text, index, null))}>
            <XIcon />
          </Button>
        </div>
      ))}
      {off > 0 && (
        <p className="text-xs text-muted-foreground">
          {off === 1 ? "1 jumper is" : `${off} jumpers are`} off this size, kept for a longer one.{" "}
          <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => onChange(on.map(({ jumper }) => `${jumper.a} ${jumper.b} ${jumper.color}`).join(", "))}>
            Remove
          </button>
        </p>
      )}
    </div>
  )
}
