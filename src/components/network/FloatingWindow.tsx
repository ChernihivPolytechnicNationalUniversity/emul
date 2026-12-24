import * as React from "react"
import { XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

type Props = { label: string; title: string; owner: string; narrow: boolean; start?: { x: number; y: number }; onClose: () => void; children: React.ReactNode }

export function FloatingWindow({ label, title, owner, narrow, start = { x: 8, y: 40 }, onClose, children }: Props) {
  const box = React.useRef<HTMLElement>(null)
  const drag = React.useRef<{ dx: number; dy: number } | null>(null)
  const [at, setAt] = React.useState(start)
  const [dragging, setDragging] = React.useState(false)
  return (
    <section
      ref={box}
      aria-label={label}
      className={cn("absolute z-20 flex flex-col overflow-hidden bg-card text-[0.6875rem]", narrow ? "inset-0" : "h-[min(26rem,calc(100%-3rem))] max-h-full min-h-40 w-[min(26rem,calc(100%-1rem))] max-w-full min-w-64 resize rounded-lg border shadow-lg")}
      style={narrow ? undefined : { left: at.x, top: at.y }}
    >
      <div
        className={cn("flex h-8 shrink-0 items-center justify-between gap-2 border-b pr-1 pl-2.5 text-xs select-none", !narrow && (dragging ? "cursor-grabbing touch-none" : "cursor-grab touch-none"))}
        onPointerDown={(e) => {
          if (narrow || e.button || (e.target as HTMLElement).closest("button")) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { dx: e.clientX - at.x, dy: e.clientY - at.y }
          setDragging(true)
        }}
        onPointerMove={(e) => {
          const el = box.current
          const host = el?.offsetParent
          if (!drag.current || !el || !host) return
          const within = (v: number, room: number) => Math.max(0, Math.min(room, v))
          setAt({ x: within(e.clientX - drag.current.dx, host.clientWidth - el.offsetWidth), y: within(e.clientY - drag.current.dy, host.clientHeight - el.offsetHeight) })
        }}
        onLostPointerCapture={() => {
          drag.current = null
          setDragging(false)
        }}
      >
        <span className="truncate font-medium">{title}</span>
        <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
          {owner}
          <Button variant="ghost" size="icon-xs" aria-label={`Close ${title.toLowerCase()}`} onClick={onClose}>
            <XIcon />
          </Button>
        </span>
      </div>
      <div className={cn("flex min-h-0 flex-1 flex-col", dragging && "pointer-events-none")}>{children}</div>
    </section>
  )
}
