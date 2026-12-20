import { useState } from "react"
import type { DcPart } from "@/schematic/dc-jack"
import { partBox } from "@/schematic/printed-text"
import { usbGeometry, usbPort } from "@/schematic/usb-connectors"
import type { UsbPart } from "./connector-examples"
import { DcConnector } from "./DcConnector"
import { UsbConnector } from "./UsbConnector"

const CELL_PX = 42
const g = (cells: number) => cells * CELL_PX

function useConnectors(parts: (UsbPart | DcPart)[], initial: boolean) {
  const [on, setOn] = useState<Record<string, boolean>>(() => Object.fromEntries(parts.map((p) => [p.id, initial])))
  const boxes = parts.map((p) => partBox(p)!)
  const x0 = Math.min(...boxes.map((b) => b.x)) - 0.5
  const y0 = Math.min(...boxes.map((b) => b.y)) - 0.5
  const x1 = Math.max(...boxes.map((b) => b.x + b.w)) + 0.5
  const y1 = Math.max(...boxes.map((b) => b.y + b.h)) + 0.5
  const toggle = (id: string) => setOn(s => ({ ...s, [id]: !s[id] }))
  const frame = { width: g(x1 - x0), height: g(y1 - y0), viewBox: `${g(x0)} ${g(y0)} ${g(x1 - x0)} ${g(y1 - y0)}` }
  return { frame, on, toggle }
}

export function UsbConnectorPreview({ parts, initial, serial = false }: { parts: UsbPart[]; initial: boolean; serial?: boolean }) {
  const { frame, on, toggle } = useConnectors(parts, initial)
  return (
    <svg {...frame} className="bg-background">
      {serial &&
        parts.map((p) => {
          const { mouth } = usbGeometry(p)
          const across = p.side === "top" || p.side === "bottom"
          const inward = p.side === "left" || p.side === "top" ? 1 : -1
          const edge = (across ? p.y : p.x) + (inward * -mouth) / 2.54 + inward * 0.3
          const a = across ? { x: p.x - 5, y: edge } : { x: edge, y: p.y - 5 }
          const b = across ? { x: p.x + 5, y: edge + inward * 6 } : { x: edge + inward * 8, y: p.y + 5 }
          return <rect key={`${p.id}-board`} x={g(Math.min(a.x, b.x))} y={g(Math.min(a.y, b.y))} width={g(Math.abs(b.x - a.x))} height={g(Math.abs(b.y - a.y))} className="fill-card stroke-border" strokeWidth={1} />
        })}
      {parts.map((p) => (
        <UsbConnector key={p.id} part={p} g={g} plugged={on[p.id]} title={p.label} textScale={1} partText={() => undefined} onToggle={() => toggle(p.id)} />
      ))}
      {serial &&
        parts.flatMap((p) => {
          const { mouth } = usbGeometry(p)
          const inward = p.side === "left" || p.side === "top" ? 1 : -1
          const port = usbPort({ ...p, serial: { edge: (p.side === "left" || p.side === "right" ? p.x : p.y) - (inward * mouth) / 2.54 + inward * 0.3, tx: { kind: "digital" }, rx: { kind: "digital" } } })
          return [
            ...port.pins.map((pin) => <circle key={`${p.id}-${pin.id}`} data-serial={pin.id} cx={g(pin.x)} cy={g(pin.y)} r={g(0.25)} className="fill-background stroke-foreground" strokeWidth={1.5} />),
            ...port.body.map((t, k) =>
              t.type === "text" ? (
                <text key={`${p.id}-t${k}`} x={g(t.x)} y={g(t.y)} fontSize={g(t.size ?? 0.4)} textAnchor={t.anchor ?? "middle"} dominantBaseline="central" className="fill-foreground font-mono">
                  {t.text}
                </text>
              ) : null,
            ),
          ]
        })}
    </svg>
  )
}

export function DcConnectorPreview({ parts, initial }: { parts: DcPart[]; initial: boolean }) {
  const { frame, on, toggle } = useConnectors(parts, initial)
  return (
    <svg {...frame} className="bg-background">
      {parts.map((p) => (
        <DcConnector key={p.id} part={p} g={g} plugged={on[p.id]} title={p.label} onToggle={() => toggle(p.id)} />
      ))}
    </svg>
  )
}
