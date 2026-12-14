import { useState } from "react"
import { expect } from "storybook/test"
import { DC_KINDS, type DcPart, dcJack } from "@/schematic/dc-jack"
import { partBox } from "@/schematic/printed-text"
import type { DcConnectorKind, Side } from "@/schematic/types"
import preview from "../../../.storybook/preview"
import { DcConnector } from "./DcConnector"

const CELL_PX = 42
const g = (cells: number) => cells * CELL_PX
const KINDS = Object.keys(DC_KINDS) as DcConnectorKind[]
const SIDES: Side[] = ["left", "right", "top", "bottom"]

function Field({ parts, initial }: { parts: DcPart[]; initial: boolean }) {
  const [on, setOn] = useState<Record<string, boolean>>(() => Object.fromEntries(parts.map((p) => [p.id, initial])))
  const boxes = parts.map((p) => partBox(p)!)
  const x0 = Math.min(...boxes.map((b) => b.x)) - 0.5
  const y0 = Math.min(...boxes.map((b) => b.y)) - 0.5
  const x1 = Math.max(...boxes.map((b) => b.x + b.w)) + 0.5
  const y1 = Math.max(...boxes.map((b) => b.y + b.h)) + 0.5
  return (
    <svg width={g(x1 - x0)} height={g(y1 - y0)} viewBox={`${g(x0)} ${g(y0)} ${g(x1 - x0)} ${g(y1 - y0)}`} className="bg-background">
      {parts.map((p) => (
        <DcConnector key={p.id} part={p} g={g} plugged={on[p.id]} title={p.label} onToggle={() => setOn((s) => ({ ...s, [p.id]: !s[p.id] }))} />
      ))}
    </svg>
  )
}

const part = (connector: DcConnectorKind, side: Side, x = 0, y = 0): DcPart =>
  dcJack({ id: `${connector}-${side}-${x}-${y}`, label: DC_KINDS[connector].name, connector, side, x, y, centre: "VIN", sleeve: "GND", volts: "9 V" }).part

const meta = preview.meta({
  title: "Field/DcConnector",
  component: Field,
  args: { parts: [part("dc5521", "left")], initial: false },
})

export const Dc5521 = meta.story({
  play: async ({ canvasElement, userEvent }) => {
    const dc = canvasElement.querySelector<SVGGElement>("[data-dc]")!
    await expect(dc.dataset.plugged).toBe("false")
    await userEvent.click(dc)
    await expect(dc.dataset.plugged).toBe("true")
  },
})

export const Plugged = meta.story({ args: { initial: true } })

export const AllKinds = meta.story({
  args: { parts: KINDS.map((k, i) => part(k, "left", 0, i * 5)) },
})

export const FourSides = meta.story({
  args: { parts: SIDES.map((side) => part("dc35135", side, side === "left" ? -12 : side === "right" ? 12 : 0, side === "top" ? -12 : side === "bottom" ? 12 : 0)) },
})
