import * as React from "react"
import { cn } from "@/lib/utils"
import { getDef } from "@/schematic/registry"
import { objectLocalPoint, objectRect, orientationOf, orientSide } from "@/schematic/geometry"
import { partBox } from "@/schematic/printed-text"
import type { PlacedObject, Point } from "@/schematic/types"
import type { SerialSource } from "./sources"

/** Screen pixels between the connector and its badge. */
const GAP_PX = 6
/** Screen pixels from one badge to the next on the same connector (a CDC port and a keyboard). */
const STACK_PX = 18

type Badge = { source: SerialSource; at: Point; /** Which way the badge sits off the point. */ side: "top" | "bottom" | "left" | "right"; /** Badges before it on the same connector. */ nth: number }

/**
 * The port name on each board's USB connector, and on each wired terminal: what the PC calls it,
 * as a sticker would on a bench. A click opens it in the Computer tab. Drawn in field coordinates
 * at a constant on-screen size, so it rides along with pan and zoom.
 */
export function PortBadges({ sources, objects, grid, scale, unread, onOpen }: {
  sources: readonly SerialSource[]
  objects: readonly PlacedObject[]
  grid: number
  scale: number
  /** Unread rows per source id (0 or absent: nothing new); `fault` marks a line error among them. */
  unread: (id: string) => { rows: number; faults: number }
  onOpen: (id: string) => void
}) {
  const byId = React.useMemo(() => new Map(objects.map((o) => [o.id, o])), [objects])
  const badges = React.useMemo(() => {
    const out: Badge[] = []
    const onConnector = new Map<string, number>()
    // A board's USB device entry gets a badge only while it has no port or HID function to show for it.
    const withFunctions = new Set(sources.filter((s) => s.kind === "port" || s.kind === "hid").map((s) => s.object))
    for (const source of sources) {
      if (source.kind === "usb" && withFunctions.has(source.object)) continue
      const obj = byId.get(source.object)
      const def = obj && getDef(obj.def)
      if (!obj || !def) continue
      if (source.kind === "port" || source.kind === "usb" || source.kind === "hid") {
        // A board's own USB (its CDC ports, HID functions, the device) on the connector its OTG core is wired to; a bridge's port on the board's first USB connector.
        const native = source.kind === "usb" || source.kind === "hid" || (source.kind === "port" && source.usb) ? def.nativeUsb?.part : undefined
        const usbParts = def.parts.filter((p): p is Extract<typeof p, { type: "usb" }> => p.type === "usb")
        const usb = (native && usbParts.find((p) => p.id === native)) || usbParts[0]
        if (!usb) continue
        // Beside the connector, clear of its drawing, across from the way the cable leaves it.
        const box = partBox(usb)
        const along = usb.side === "top" || usb.side === "bottom"
        const local = box ? (along ? { x: box.x + box.w, y: usb.y } : { x: usb.x, y: box.y + box.h }) : { x: usb.x, y: usb.y }
        const side = orientSide(along ? "right" : "bottom", orientationOf(obj))
        const at = objectLocalPoint(obj, def, local, grid)
        // A part turned 45° has a diagonal side: the badge then just sits to the right.
        const slot = `${obj.id}:${usb.id}`
        const nth = onConnector.get(slot) ?? 0
        onConnector.set(slot, nth + 1)
        out.push({ source, at, nth, side: side === "top" || side === "bottom" || side === "left" || side === "right" ? side : "right" })
      } else {
        const r = objectRect(obj, grid)
        out.push({ source, at: { x: r.x + r.w, y: r.y }, side: "top", nth: 0 })
      }
    }
    return out
  }, [sources, byId, grid])

  const k = 1 / scale
  return (
    <div data-slot="port-badges" className="pointer-events-none absolute top-0 left-0">
      {badges.map(({ source, at, side, nth }) => {
        const u = unread(source.id)
        const shift =
          side === "right" ? `translate(${GAP_PX}px, -50%)` : side === "bottom" ? `translate(-50%, ${GAP_PX}px)` : side === "left" ? `translate(calc(-100% - ${GAP_PX}px), -50%)` : `translate(-100%, calc(-100% - ${GAP_PX}px))`
        // More than one on a connector: the next goes beside it, across the way the badge leans off.
        const stack = nth ? (side === "left" || side === "right" ? ` translateY(${nth * STACK_PX}px)` : ` translateX(${nth * 4 * STACK_PX}px)`) : ""
        return (
          <button
            key={source.id}
            type="button"
            data-port-badge={source.id}
            title={`${source.name}: ${source.detail}${source.plugged ? "" : " (unplugged)"}. Open it in the Computer tab`}
            aria-label={`Open ${source.name} (${source.ref}) in the Computer tab`}
            className={cn(
              "pointer-events-auto absolute flex origin-top-left items-center gap-1 rounded-full border bg-background/95 px-1.5 font-mono text-[10px] leading-4 font-medium whitespace-nowrap text-primary shadow-sm hover:bg-primary hover:text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              !source.plugged && "text-muted-foreground opacity-70",
            )}
            style={{ left: at.x, top: at.y, transform: `scale(${k}) ${shift}${stack}` }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              onOpen(source.id)
            }}
          >
            {source.name}
            {u.rows + u.faults > 0 && <span className={cn("size-1.5 rounded-full", u.faults ? "bg-destructive" : "bg-primary")} />}
          </button>
        )
      })}
    </div>
  )
}
