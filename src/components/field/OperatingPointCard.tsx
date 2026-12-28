import * as React from "react"
import { InfoIcon, TriangleAlertIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { PlacedObject } from "@/schematic/types"
import { operatingPointNotes } from "./operating-point-notes"
import type { Answer } from "./use-operating-point"

/** Says that the field shows the DC operating point, and what there is to know about it besides its values. */
export function OperatingPointCard({ answer, objects, onClose, className, ...props }: React.ComponentProps<"div"> & { answer: Answer | null; objects: readonly PlacedObject[]; onClose: () => void }) {
  const notes = answer ? operatingPointNotes(answer, objects) : []
  return (
    <div data-slot="operating-point" role="status" className={cn("w-64 rounded-md border bg-card/95 px-2.5 py-2 text-card-foreground shadow-md backdrop-blur-sm", className)} {...props}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-medium">DC operating point</div>
          <div className="text-[0.6875rem] leading-tight text-muted-foreground">{answer ? "The circuit at rest: capacitors open, coils as wires." : "Calculating…"}</div>
        </div>
        <Button variant="ghost" size="icon-sm" className="-mt-1 -mr-1 shrink-0" onClick={onClose} aria-label="Close the operating point">
          <XIcon />
        </Button>
      </div>
      {notes.length > 0 && (
        <ul className="mt-1.5 flex max-h-40 flex-col gap-1 overflow-y-auto text-[0.6875rem] leading-tight">
          {notes.map((n, i) => (
            <li key={i} className="flex gap-1.5">
              {n.kind === "info" ? <InfoIcon className="size-3 shrink-0 text-muted-foreground" /> : <TriangleAlertIcon className={cn("size-3 shrink-0", n.kind === "error" ? "text-destructive" : "text-warning")} />}
              <span className="min-w-0">{n.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
