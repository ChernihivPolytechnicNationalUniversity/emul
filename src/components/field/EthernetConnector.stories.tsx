import { useState } from "react"
import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { partTier, type Tier } from "@/schematic/detail"
import { contactLayout, ethernetFrame, ethernetSockets, type EthernetSocket } from "@/schematic/ethernet-connector"
import type { Side } from "@/schematic/types"
import preview from "../../../.storybook/preview"
import { EthernetExchange } from "./EthernetExchange"
import { EthernetConnector } from "./EthernetConnector"
import { cableControls } from "./connector-examples"
import { detailControl } from "./label-controls"

type Controls = { connector: EthernetSocket; side: Side; zoom: number; tier: Tier | "auto"; initial: boolean }
const defaults: Controls = { connector: "Shielded", side: "left", initial: false, zoom: 100, tier: "auto" }
const standardExamples = ["RJ11", "RJ14", "RJ25", "Shielded"] as const
const example = { controls: { disable: true } }

function Sample({ connector, side, zoom, tier, initial, label }: Controls & { label?: string }) {
  const [plugged, setPlugged] = useState(initial)
  const { standard } = ethernetSockets[connector]
  const { svg, cell, x, y } = ethernetFrame(connector, side, zoom)
  // Fit a whole cable at 100% on a phone. Larger zooms scroll inside the story.
  const maxWidth = label ? "100%" : `min(${Math.max(100, zoom)}%, calc((100vw - 2rem) * ${zoom / 100}))`
  return <svg {...svg} className="mx-auto block h-auto" style={{ maxWidth }}>
    <g transform={`translate(${x} ${y})`}>
      <EthernetConnector connector={connector} side={side} name={label ?? (standard === "RJ45" ? connector + " " : "") + standard + " cable"}
        value={plugged} onChange={() => setPlugged(v => !v)} tier={tier === "auto" ? partTier("EthernetConnector", cell) : tier} />
    </g>
  </svg>
}

function Preview(args: Controls) {
  return <Sample key={String(args.initial)} {...args} />
}

function Gallery({ items }: { items: (Partial<Controls> & { label: string })[] }) {
  return <div className="flex max-w-[calc(100vw-2rem)] flex-wrap items-center justify-center gap-2 text-center text-foreground sm:gap-6">
    {items.map(item => <figure key={item.label} className="grid max-w-full min-w-0 justify-items-center gap-2">
      <Sample {...defaults} {...item} />
      <figcaption className="text-xs font-medium sm:text-sm">{item.label}</figcaption>
    </figure>)}
  </div>
}

const meta = preview.meta({
  title: "Field/Connectors/EthernetConnector",
  component: Preview,
  parameters: { controls: controlsFor("EthernetConnector") },
  args: defaults,
  argTypes: {
    connector: {
      name: "Connector", options: Object.keys(ethernetSockets),
      control: { type: "select", labels: { Shielded: "RJ45 — Shielded", Plastic: "RJ45 — Plastic", RJ11: "RJ11 — 6P2C", RJ14: "RJ14 — 6P4C", RJ25: "RJ25 — 6P6C" } },
      description: "Choose an RJ standard and its socket. Only the shielded RJ45 has built-in lights.",
    },
    ...cableControls,
    initial: { name: "Plugged in at start", control: "boolean", description: "Change the starting state and reset the cable." },
    tier: detailControl,
  },
})

export const Playground = meta.story({
  play: async ({ globals, canvas, userEvent }) => {
    if (!globals.exercise) return
    const port = canvas.getByRole("button", { name: "Shielded RJ45 cable" })
    await expect(port.querySelector('[data-feature="port-mark"]')).toBeVisible()
    await expect(port).toHaveAttribute("aria-pressed", "false")
    await userEvent.click(port)
    await expect(port).toHaveAttribute("aria-pressed", "true")
    await expect(port.querySelector('[data-light="green"]')).toHaveAttribute("data-on", "true")
    port.focus()
    await userEvent.keyboard("{Enter}")
    await expect(port).toHaveAttribute("aria-pressed", "false")
  },
})

export const RJStandards = meta.story({
  name: "RJ standards",
  parameters: example,
  render: () => <div className="mx-auto grid max-w-[calc(100vw-2rem)] grid-cols-2 gap-4 text-center text-foreground sm:grid-cols-4 sm:gap-8">
    {standardExamples.map(connector => {
      const { standard, pins } = ethernetSockets[connector]
      const layout = contactLayout(connector)
      const usage = standard === "RJ45" ? "Ethernet" : pins.length === 2 ? "1 line" : pins.length / 2 + " lines"
      return <figure key={connector} className="min-w-0 [&>svg]:h-[clamp(10rem,50svh-5.5rem,23.4rem)] sm:[&>svg]:h-[clamp(12rem,100svh-6.5rem,23.4rem)]">
        <Sample {...defaults} connector={connector} zoom={44} side="bottom" label={standard + " " + layout + " cable"} />
        <figcaption className="mt-2 text-sm">
          <strong>{standard}</strong>
          <div className="font-mono text-xs">{layout}</div>
          <div className="text-xs text-muted-foreground">{usage}</div>
        </figcaption>
      </figure>
    })}
  </div>,
  play: async ({ canvas, globals, userEvent }) => {
    const ports = canvas.getAllByRole("button")
    await expect(ports.map(port => port.querySelectorAll("[data-contact]").length)).toEqual([2, 4, 6, 8])
    if (!globals.exercise) return
    await userEvent.click(ports[0])
    await expect(ports[0]).toHaveAttribute("aria-pressed", "true")
    await expect(ports[3]).toHaveAttribute("aria-pressed", "false")
  },
})

export const PacketExchange = meta.story({
  name: "Packet exchange",
  parameters: example,
  render: () => <EthernetExchange />,
  play: async ({ canvas, globals, userEvent }) => {
    await expect(canvas.getAllByRole("row")).toHaveLength(5)
    if (!globals.exercise) return
    await userEvent.click(canvas.getByRole("button", { name: "Step" }))
    await expect(canvas.getByRole("status")).toHaveTextContent("Paused (1/4)")
    await userEvent.click(canvas.getByRole("button", { name: "ARP + ICMP" }))
    await expect(canvas.getByText("Ping the board")).toBeVisible()
    await userEvent.click(canvas.getByRole("button", { name: "Play" }))
    await userEvent.click(canvas.getByRole("button", { name: "Netduino Plus 2 cable" }))
    await expect(canvas.getByRole("button", { name: "Play" })).toBeDisabled()
  },
})

export const Plugged = meta.story({ args: { initial: true } })

export const BoardSockets = meta.story({
  name: "Board sockets",
  parameters: example,
  render: () => <Gallery items={[
    { label: "Nucleo-F429ZI CN14", side: "bottom", zoom: 52 },
    { label: "Netduino Plus 2 J9", connector: "Plastic", side: "left", zoom: 52 },
  ]} />,
})

export const Zoom = meta.story({
  parameters: example,
  render: () => <Gallery items={[65, 25, 10].map(zoom => ({ label: zoom + "%", zoom, side: "bottom" }))} />,
})
