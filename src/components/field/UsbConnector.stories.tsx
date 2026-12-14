import { useState } from "react"
import { expect } from "storybook/test"
import { partBox } from "@/schematic/printed-text"
import type { PartDef, Side, UsbConnectorKind } from "@/schematic/types"
import { USB_KINDS, usbGeometry, usbPort } from "@/schematic/usb-connectors"
import preview from "../../../.storybook/preview"
import { UsbConnector } from "./UsbConnector"

type UsbPart = Extract<PartDef, { type: "usb" }>

const CELL_PX = 42
const g = (cells: number) => cells * CELL_PX
const KINDS = Object.keys(USB_KINDS) as UsbConnectorKind[]
const SIDES: Side[] = ["left", "right", "top", "bottom"]

function Field({ parts, initial, serial = false }: { parts: UsbPart[]; initial: boolean; serial?: boolean }) {
  const [on, setOn] = useState<Record<string, boolean>>(() => Object.fromEntries(parts.map((p) => [p.id, initial])))
  const boxes = parts.map((p) => partBox(p)!)
  const x0 = Math.min(...boxes.map((b) => b.x)) - 0.5
  const y0 = Math.min(...boxes.map((b) => b.y)) - 0.5
  const x1 = Math.max(...boxes.map((b) => b.x + b.w)) + 0.5
  const y1 = Math.max(...boxes.map((b) => b.y + b.h)) + 0.5
  return (
    <svg width={g(x1 - x0)} height={g(y1 - y0)} viewBox={`${g(x0)} ${g(y0)} ${g(x1 - x0)} ${g(y1 - y0)}`} className="bg-background">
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
        <UsbConnector key={p.id} part={p} g={g} plugged={on[p.id]} title={p.label} textScale={1} partText={() => undefined} onToggle={() => setOn((s) => ({ ...s, [p.id]: !s[p.id] }))} />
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

const part = (connector: UsbConnectorKind, side: Side, label: string, x = 0, y = 0): UsbPart => ({ type: "usb", id: `${connector}-${side}-${x}-${y}`, label, connector, side, x, y })

const meta = preview.meta({
  title: "Field/UsbConnector",
  component: Field,
  args: { parts: [part("usb-c", "left", "USB-C")], initial: true },
})

export const UsbC = meta.story({
  play: async ({ canvasElement, userEvent }) => {
    const usb = canvasElement.querySelector<SVGGElement>("[data-usb]")!
    await expect(usb.dataset.plugged).toBe("true")
    await userEvent.click(usb)
    await expect(usb.dataset.plugged).toBe("false")
  },
})

export const Unplugged = meta.story({ args: { initial: false } })

export const AllKinds = meta.story({
  args: { parts: KINDS.map((k, i) => part(k, "left", USB_KINDS[k].name, 0, i * 7)) },
})

export const FourSides = meta.story({
  args: { parts: SIDES.map((side) => part("micro-b", side, "CN1 USB", side === "left" ? -3 : side === "right" ? 3 : 0, side === "top" ? -3 : side === "bottom" ? 3 : 0)) },
})

export const LongLabel = meta.story({
  args: { parts: [part("micro-ab", "bottom", "Core746I USB OTG")] },
})

export const SerialPort = meta.story({
  args: {
    serial: true,
    parts: SIDES.map((side, i) => part((["usb-b", "mini-b", "micro-b", "usb-c"] as const)[i], side, ["USB-B", "Mini-USB", "CN1 USB", "USB-C"][i], side === "left" ? -11 : side === "right" ? 11 : 0, side === "top" ? -11 : side === "bottom" ? 11 : 0)),
  },
  play: async ({ canvasElement }) => {
    const usb = [...canvasElement.querySelectorAll<SVGGElement>("[data-usb]")]
    const pins = [...canvasElement.querySelectorAll<SVGCircleElement>("[data-serial]")]
    await expect(pins).toHaveLength(usb.length * 2)
    for (const pin of pins) {
      const a = pin.getBoundingClientRect()
      for (const u of usb) {
        const socket = u.querySelector("g[transform] > g:last-child")!.getBoundingClientRect()
        const overlaps = a.left < socket.right && a.right > socket.left && a.top < socket.bottom && a.bottom > socket.top
        await expect(overlaps).toBe(false)
      }
    }
  },
})
