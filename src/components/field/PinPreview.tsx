import { useState } from "react"
import { Button } from "@/components/ui/button"
import { arduinoNano } from "@/schematic/components/arduino-nano"
import { arduinoUno } from "@/schematic/components/arduino-uno"
import { resistor } from "@/schematic/components/basic"
import { ne555 } from "@/schematic/components/ne555"
import { oledSpi } from "@/schematic/components/oled"
import { olimexStm32H405 } from "@/schematic/components/olimex-stm32-h405"
import { DIR } from "@/schematic/geometry"
import { GRID } from "@/schematic/grid"
import type { PinDef, PinKind, Side } from "@/schematic/types"
import { autoNetColor, wireColorVar, type WireColorKey } from "@/schematic/wire-colors"
import { wireNets } from "@/schematic/wires/graph"
import { fieldDetail } from "./detail"
import { dotGridStyle } from "./dot-grid"
import { IcSymbol } from "./IcSymbol"
import { Pin, type PinProps } from "./Pin"
import { firstLabelLine, LABEL_LINE_HEIGHT, labelKnockout, labelOrigin, pinLabelPlacement, SECONDARY_LABEL_SCALE } from "./pin-label"
import { PIN_MARK, PIN_MARK_CELLS } from "./pin-marker"
import { dotRadius, WIRE_PX } from "./wire-style"

const titles = {
  digital: "Digital", analog: "Analog", power: "Power", gnd: "Ground", nc: "NC", node: "Node",
} satisfies Record<PinKind, string>
const kinds = Object.keys(titles) as PinKind[]
const jtag = olimexStm32H405.pins.filter(pin => pin.connector === "JTAG")
const rtck = jtag.find(pin => pin.id === "JTAG-11")!
const mounts = { Socket: arduinoUno, Package: ne555, Lead: resistor }
const states = ["Free", "1 wire", "2 wires", "3 wires", "Contact"] as const
type State = typeof states[number]
type Controls = {
  kind: PinKind
  mount: keyof typeof mounts
  label?: string
  secondaryLabel?: string
  labelAt?: Side
  state: State
  color: WireColorKey | "Auto"
  zoom: number
}

function Sample({ kind, mount, state, color, zoom, size, label, secondaryLabel, labelAt = "right" }: Controls & { size: number }) {
  const grid = GRID * zoom / 100
  const detail = fieldDetail(GRID, zoom / 100, 1)
  const radius = size / 2
  const mark = PIN_MARK_CELLS * grid
  const at = { x: 0, y: 0 }
  const terminal = { key: "A", at, kind, socket: mount === "Socket" }
  const touching = state === "Contact"
  const caption = detail.labels && !touching ? label : undefined
  const second = caption && secondaryLabel
  const placement = pinLabelPlacement(labelAt)
  const font = detail.pinLabelSize
  const origin = labelOrigin(second ? firstLabelLine(placement, font) : placement, font)
  const lines = caption ? [labelKnockout(caption, placement.anchor, font).solid] : []
  if (second) lines.push(labelKnockout(second, placement.anchor, font * SECONDARY_LABEL_SCALE).solid)
  const left = Math.min(-radius, ...lines.map(box => (origin.x + box.x) * grid))
  const right = Math.max(radius, ...lines.map(box => (origin.x + box.x + box.w) * grid))
  const top = Math.min(-radius, ...lines.map(box => (origin.y + box.y) * grid))
  const bottom = Math.max(radius, ...lines.map((box, i) => (origin.y + i * font * LABEL_LINE_HEIGHT + box.y + box.h) * grid))
  const ends = (["left", "top", "bottom", "right"] as const)
    .filter(side => side !== (caption ? labelAt : "right"))
    .map(side => ({ x: DIR[side].x * GRID, y: DIR[side].y * GRID }))
  const wires = ends.slice(0, touching ? 0 : states.indexOf(state)).map((b, i) => ({ id: String(i), a: at, b }))
  const nets = wireNets(wires, touching ? [terminal, { key: "B", at }] : [terminal])
  const net = nets.netOfPin(terminal.key)
  const ink = net && wires.length ? wireColorVar(color === "Auto" ? autoNetColor(nets.kindsOf(net)) : color) : undefined
  const junction = nets.junctions().length > 0
  const length = radius * 0.86
  const rightOccupied = (caption && labelAt === "right") || wires.some(wire => wire.b.x > 0)
  return (
    <svg width={right - left} height={bottom - top} viewBox={[left, top, right - left, bottom - top].join(" ")}
      role="img" aria-label={[caption, second, titles[kind], mount, state, zoom + "%"].filter(Boolean).join(", ")} className="group/pin mx-auto block shrink-0">
      {mount === "Lead" && <line x2={length} y2={rightOccupied ? length : 0} stroke="var(--foreground)" strokeWidth={WIRE_PX} />}
      {wires.map(({ id, b }) => <line key={id} data-wire={id} x2={b.x / GRID * length} y2={b.y / GRID * length}
        stroke={ink} strokeWidth={WIRE_PX} strokeLinecap="round" />)}
      {junction && <circle data-junction="" r={dotRadius(grid, WIRE_PX)} fill={ink} />}
      {detail.pins ? <Pin definition={mounts[mount]} kind={kind} grid={grid} x={0} y={0}
        label={caption} secondaryLabel={second} labelAt={labelAt} labelSize={font}
        connected={nets.connected(terminal.key)} touching={touching} junction={junction} color={ink} /> :
        detail.pinMarks && <rect x={-mark} y={-mark} width={mark * 2} height={mark * 2} className={PIN_MARK[kind === "node" ? "digital" : kind]} />}
    </svg>
  )
}

const initial: Controls = { kind: "nc", mount: "Socket", color: "Auto", state: "Free", zoom: 100 }

type PreviewControls = Omit<Controls, "kind" | "state"> & {
  onLabelsChange?: (labels: Pick<Controls, "label" | "secondaryLabel">) => void
}

export function PinPreview({ onLabelsChange, ...controls }: PreviewControls) {
  const [selected, setKind] = useState<PinKind>(initial.kind)
  const [connection, setConnection] = useState<State>(initial.state)
  const props = { ...controls, kind: selected, state: connection }
  function selectKind(kind: PinKind) {
    if (kind === selected) return
    if (kind === "node" && !controls.label && !controls.secondaryLabel) {
      onLabelsChange?.({ label: rtck.label, secondaryLabel: rtck.secondaryLabel })
    } else if (selected === "node" && controls.label === rtck.label && controls.secondaryLabel === rtck.secondaryLabel) {
      onLabelsChange?.({ label: "", secondaryLabel: "" })
    }
    setKind(kind)
  }
  const dots = dotGridStyle(GRID, 1)
  return (
    <div className="@container mx-auto max-w-3xl bg-background text-center text-sm text-foreground">
      <div role="group" aria-label="Pin kind" className="grid grid-cols-3 gap-1 p-2 @md:grid-cols-6">
        {kinds.map(kind => <button key={kind} type="button" aria-label={titles[kind]} aria-pressed={props.kind === kind}
          className="rounded-lg border border-transparent pb-2 text-xs hover:bg-muted focus-visible:outline-2 aria-pressed:border-foreground aria-pressed:font-semibold"
          onClick={() => selectKind(kind)}>
          <Sample {...initial} kind={kind} size={44} zoom={175} />
          {titles[kind]}
        </button>)}
      </div>
      <div className="grid grid-cols-1 divide-y border-y @md:grid-cols-2 @md:divide-x @md:divide-y-0">
        {[400, props.zoom].map((zoom, i) =>
          <figure key={i} className="m-0 flex flex-col items-center justify-center py-3">
            <div className="flex min-h-36 w-full items-center overflow-x-auto" style={{
              backgroundImage: dots.backgroundImage, backgroundSize: dots.backgroundSize, backgroundPosition: "center",
            }}>
              <Sample {...props} zoom={zoom} size={144} />
            </div>
            <figcaption className="mt-1 text-xs tabular-nums">{i ? "Field" : "Detail"} {zoom}%</figcaption>
          </figure>)}
      </div>
      <div role="group" aria-label="Connection" className="flex flex-wrap justify-center gap-1 p-3">
        {states.map(state => <Button key={state} size="sm" variant={state === props.state ? "default" : "ghost"}
          aria-pressed={state === props.state} onClick={() => setConnection(state)}>{state}</Button>)}
      </div>
    </div>
  )
}

type Role = [kind: PinKind, label: string, role: string, style?: "overbar" | "switch" | "lead", secondaryLabel?: string]
const roles: Role[] = [
  ["digital", "IN", "Logic input"], ["digital", "OUT", "Logic output"],
  ["digital", "GPIO", "Bidirectional I/O"], ["digital", "QA", "Three-state output"],
  ["digital", "SDA", "I²C open drain"], ["digital", "SRCLK", "Clock input"],
  ["digital", "OE", "Active-low enable", "overbar"], ["digital", "TX", "Serial output"],
  ["digital", "D+", "Positive side of a differential pair"], ["digital", "D−", "Negative side of a differential pair"],
  ["analog", "A6", "Analog input"], ["analog", "VOUT", "Analog output"],
  ["analog", "AREF", "Voltage reference"], ["analog", "DISCH", "NE555 open collector"],
  ["power", "VIN", "Supply input"], ["power", "3V3", "Regulator output"],
  ["power", "VBAT", "Backup supply"], ["power", "V−", "Negative rail"],
  ["gnd", "GND", "Ground"], ["gnd", "AGND", "Analog ground"],
  ["digital", "1", "Passive lead", "lead"], ["digital", "JP1", "Exposed switch post", "switch"],
  [rtck.kind, rtck.label, "H405 JTAG-11 pull-down, no GPIO", undefined, rtck.secondaryLabel], ["nc", "NC", "No assigned signal"],
]

function LabelExample({ title, pins, place }: {
  title: string
  pins: PinDef[]
  place?: (pin: PinDef) => PinProps["labelAt"]
}) {
  const grid = 36
  const xs = pins.map(p => p.x)
  const ys = pins.map(p => p.y)
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2
  return <figure className="m-0 text-center">
    <svg width={216} height={180} viewBox="-108 -90 216 180" role="img" aria-label={title}>
      {pins.map(pin => <g key={pin.id} data-pin={pin.id}>
        <Pin kind={pin.kind} x={(pin.x - cx) * grid} y={(pin.y - cy) * grid} grid={grid}
          label={pin.label} secondaryLabel={pin.secondaryLabel} labelAt={place?.(pin) ?? pin.labelAt} />
      </g>)}
    </svg>
    <figcaption className="text-xs">{title}</figcaption>
  </figure>
}

export function PinConnections() {
  return (
    <div className="mx-auto max-w-3xl overflow-x-auto bg-card text-card-foreground">
      <table className="w-full text-center text-xs">
        <thead><tr>{["Terminal", ...states].map((name, i) => <th key={name} scope="col"
          className={"p-2 font-medium whitespace-nowrap " + (i ? "text-center" : "text-left")}>{name}</th>)}</tr></thead>
        <tbody>{[...kinds, "lead" as const].map(row =>
          <tr key={row} data-row={row} className="border-t">
            <th scope="row" className="px-2 text-left font-medium">{row === "lead" ? "Lead" : titles[row]}</th>
            {states.map(state => <td key={state}>
              <Sample {...initial} mount={row === "lead" ? "Lead" : "Socket"} kind={row === "lead" ? "digital" : row}
                color="blue" state={state} size={58} zoom={215} />
            </td>)}
          </tr>)}</tbody>
      </table>
    </div>
  )
}

export function PinElectricalRoles() {
  return (
    <dl className="mx-auto grid max-w-3xl gap-x-8 bg-card px-2 text-xs text-card-foreground min-[800px]:grid-cols-2">
      {roles.map(([kind, label, role, style, secondaryLabel]) => {
        return (
          <div key={role} className="flex items-center gap-2 border-b">
            <dt>
              <svg width={104} height={38} role="img" aria-label={[label, secondaryLabel, label !== titles[kind] && titles[kind]].filter(Boolean).join(", ")}>
                {style === "lead" && <path d="M0 19H18" stroke="var(--foreground)" strokeWidth={WIRE_PX} />}
                <Pin kind={kind} grid={32} x={18} y={19} switchContact={style === "switch"} label={label}
                  labelAt={{ offset: { x: 18 / 32, y: 0 }, angle: 0, anchor: "start" }} labelSize={13 / 32}
                  secondaryLabel={secondaryLabel} inverted={style === "overbar"} />
              </svg>
            </dt>
            <dd>{role}</dd>
          </div>
        )
      })}
    </dl>
  )
}

export function PinLabels() {
  return <div className="flex flex-wrap justify-center gap-4 bg-background text-foreground">
    <LabelExample title="Single row (Nano J2)" pins={arduinoNano.pins.filter(p => p.connector === "J2").slice(-4)} />
    <LabelExample title="Double row (H405 JTAG)" pins={jtag.slice(10, 18)} />
    <LabelExample title="Rotated labels (Nano J4)" pins={arduinoNano.pins.filter(p => p.connector === "J4")}
      place={pin => ({ offset: { x: 0, y: pin.labelAt === "top" ? -0.5 : 0.5 }, angle: -90, anchor: pin.labelAt === "top" ? "start" : "end" })} />
  </div>
}

export function PinDetail() {
  return (
    <div className="mx-auto max-w-3xl overflow-x-auto bg-card text-card-foreground">
      <table className="w-full text-center text-xs tabular-nums">
        <thead><tr>{["Zoom", ...Object.values(titles)].map(label =>
          <th key={label} scope="col" className="p-2 text-center font-medium">{label}</th>)}</tr></thead>
        <tbody>{[200, 100, 50, 25, 10, 5].map(zoom => <tr key={zoom} data-zoom={zoom} className="border-t">
          <th scope="row" className="text-center font-medium">{zoom}%</th>
          {kinds.map(kind => <td key={kind}><Sample {...initial} kind={kind} size={44} zoom={zoom} /></td>)}
        </tr>)}</tbody>
      </table>
    </div>
  )
}

export function PinModulePlacement() {
  return <div className="flex flex-wrap items-center justify-center gap-4 overflow-x-auto bg-background text-foreground">
    {[oledSpi, ne555].map(definition => <figure key={definition.id} className="m-0 max-w-full overflow-x-auto">
      <IcSymbol definition={definition} numbers wires="outward" zoom={1} />
      <figcaption className="p-2 text-center text-xs">{definition === oledSpi ? "SSD1306 (SPI)" : "NE555 (DIP-8)"}</figcaption>
    </figure>)}
  </div>
}

export function PinArduinoUno() {
  return <div className="mx-auto w-fit max-w-full overflow-x-auto"><IcSymbol definition={arduinoUno} zoom={0.85} /></div>
}
