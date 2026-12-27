import { useEffect, useId, useState } from "react"
import type { Tier } from "@/schematic/detail"
import { cableEnd, ethernetSockets, plugTravel, type EthernetSocket } from "@/schematic/ethernet-connector"
import { paint } from "@/schematic/part-shape"
import { smdLedColors } from "@/schematic/smd-led"
import type { Side } from "@/schematic/types"
import { USB_TURN } from "@/schematic/usb-connectors"
import { caseInput } from "./case-input"
import type { Lamps } from "./smd-led-detail"

type Props = {
  connector: EthernetSocket
  side: Side
  tier: Tier
  value: boolean
  name: string
  /** Absent on a board: its cable is plugged in the Network panel. */
  onChange?: () => void
  activity?: boolean
  link?: boolean
  reach?: number
  /** The board's own lights: `LINK` blinks with traffic, `SPEED` is lit at 100 Mbit/s. */
  lamps?: { id: string; feed: Lamps }
}

const edge = "color-mix(in oklch, var(--foreground) 42%, var(--secondary))"
const fold = "color-mix(in oklch, var(--foreground) 23%, var(--secondary))"
const pen = { strokeWidth: 1, vectorEffect: "non-scaling-stroke", strokeLinecap: "round", strokeLinejoin: "round" } as const
const slots = {
  6: [-2.5, -1.5, -.5, .5, 1.5, 2.5],
  8: [-3.5, -2.5, -1.5, -.5, .5, 1.5, 2.5, 3.5],
}
const sides = [-1, 1]
const brass = "color-mix(in oklch, var(--wire-yellow) 68%, var(--muted-foreground))"

function Plug({ tier, connector }: Pick<Props, "tier" | "connector">) {
  const { positions, pins, plugWidth } = ethernetSockets[connector]
  const scale = plugWidth / ethernetSockets.Shielded.plugWidth
  return <g transform={`scale(1 ${scale})`}>
    <rect x="-15" y="-5.72" width="15" height="11.44" rx=".28" fill={paint.soft} stroke={fold} {...pen} />
    {tier !== "silhouette" && <>
      <path d="M-13.8 -5.1H-.65V5.1H-13.8M-4.16 -5.09V5.09" stroke={fold} {...pen} fill="none" />
      {tier === "full" && slots[positions].map((y, i) => {
        const fitted = pins.some(pin => pin === i + 1)
        return <rect key={y} data-contact={fitted ? i + 1 : undefined} data-empty-slot={fitted ? undefined : i + 1}
          x="-3.87" y={y / scale - .28} width="3.28" height=".56" rx=".08"
          fill={fitted ? brass : "none"} stroke={fitted ? "none" : fold} {...pen} />
      })}
    </>}
    {tier === "full" && <path d="M-14 -1.98H-12.6L-11.9 -1.45H-6.2Q-5.9 -1.45 -5.9 -1.15V1.15Q-5.9 1.45 -6.2 1.45H-11.9L-12.6 1.98H-14 M-11.9 -1.45V1.45"
      fill={paint.metal} stroke={edge} {...pen} />}
    <rect x="-26.5" y="-3.25" width="7.4" height="6.5" rx=".45" fill={paint.rubber} />
    {tier !== "silhouette" && [-25, -23.5, -22].map(x =>
      <rect key={x} x={x} y="-3.25" width=".3" height="6.5" fill={paint.rib} />)}
    <path d="M-20.5 -3.25L-18.4 -5.51Q-18.2 -5.72 -17.89 -5.72H-14V5.72H-17.89Q-18.2 5.72 -18.4 5.51L-20.5 3.25Z" fill={paint.rubber} />
    <rect x="-14.91" y="-6.06" width="1.08" height="12.12" rx=".22" fill={paint.rubber} />
    {tier === "full" && <path d="M-20.53 -3.14V3.14" fill="none" stroke={paint.rib} {...pen} />}
  </g>
}

function Lens({ y, color, on }: { y: number; color: "green" | "amber"; on: boolean }) {
  return <g transform={`translate(1.3 ${y})`} data-light={color} data-on={on}>
    <rect x="-.88" y="-.55" width="1.76" height="1.1" rx=".22" fill={paint.rim} />
    {on && <g data-emission="">
      <rect x="-1.12" y="-.79" width="2.24" height="1.58" rx=".43" fill={smdLedColors[color]} opacity=".23" />
      <rect x="-.88" y="-.55" width="1.76" height="1.1" rx=".22" fill={smdLedColors[color]} />
    </g>}
  </g>
}

function useLamp(lamps: Props["lamps"], name: "LINK" | "SPEED") {
  const [on, setOn] = useState(false)
  const { id, feed } = lamps ?? {}
  useEffect(() => feed?.subscribe(`${id}-${name}`, level => setOn(level > 0)), [feed, id, name])
  return !!lamps && on
}

function Housing({ connector, tier, side }: Pick<Props, "connector" | "tier" | "side">) {
  const { width, depth, lights, positions, plugWidth } = ethernetSockets[connector]
  const r = width / 2
  const seam = lights ? fold : paint.rib
  return <>
    <rect data-feature="case" x="0" y={-r} width={depth} height={width} rx=".42"
      fill={lights ? paint.soft : paint.rubber} stroke={lights ? paint.edge : paint.glass} {...pen} />
    {tier !== "silhouette" && <>
      <path d={`M.78 ${-plugWidth / 2 - .28}v${plugWidth + .56}`} fill="none" stroke={edge} {...pen} />
      {sides.map(s => <path key={s} d={`M2.6 ${s * (r - .8)}H${depth - .48}`} stroke={seam} {...pen} />)}
    </>}
    {tier === "full" &&
      <g data-feature="port-mark" transform={`translate(${depth / 2 + .3} 0) rotate(${-USB_TURN[side]})`}
        stroke={lights ? edge : paint.metal} fill="none" strokeWidth=".25" strokeLinejoin="round" strokeLinecap="round">
        <path d="M-2.7 2.15V-1.05H-1.6V-1.6H-.98V-2.15H.98V-1.6H1.6V-1.05H2.7V2.15Z" />
        {slots[positions].map(y => <path key={y} d={`M${y * .55} 2.08V1.32`} />)}
      </g>}
    {tier === "full" && sides.map(s =>
      <rect key={s} x={depth - 2.72} y={s * (r - 2.47) - .23} width="1.12" height=".46" rx=".23" fill={lights ? edge : paint.rib} />)}
  </>
}

export function EthernetConnector({
  connector, side, tier, value, name, onChange, activity = false, link = value, reach = -cableEnd, lamps,
}: Props) {
  const lit = { green: useLamp(lamps, "LINK"), amber: useLamp(lamps, "SPEED") }
  const clip = useId()
  const { width, depth, lights, plugWidth } = ethernetSockets[connector]
  const cord = plugWidth / ethernetSockets.Shielded.plugWidth
  const control = onChange
    ? { ...caseInput(onChange), role: "button", "aria-label": name, "aria-pressed": value }
    : { role: "img", "aria-label": name + (value ? ", cable in" : ", no cable") }
  return <g {...control} data-ethernet={connector} data-tier={tier} data-plugged={value}
    transform={`rotate(${USB_TURN[side]})`}>
    <title>{name + (onChange ? value ? " — unplug" : " — plug in" : value ? " — cable in" : " — connect it in Network")}</title>
    <clipPath id={clip}>
      <rect x={-reach} y={-width / 2} width={reach} height={width} />
    </clipPath>
    {onChange && <rect x={-reach} y={-width / 2} width={depth + reach} height={width} fill="transparent" />}
    <Housing connector={connector} tier={tier} side={side} />
    <g clipPath={`url(#${clip})`} className="transition-opacity duration-300 ease-out motion-reduce:transition-none" opacity={value || reach > -cableEnd ? 1 : .6}>
      {/* The cord keeps still and ends under the plug, wherever the plug is. */}
      <rect x={-reach} y={-2.62 * cord} width={reach - 14} height={5.24 * cord} fill={paint.rubber} />
      <g data-plug="" style={{ transform: `translateX(${value ? plugTravel.seated : plugTravel.free}px)` }}
        className="transition-transform duration-300 ease-out motion-reduce:transition-none">
        <Plug connector={connector} tier={tier} />
      </g>
    </g>
    {lights && tier !== "silhouette" && <>
      <Lens color="green" on={onChange ? link : lit.green} y={1.17 - width / 2} />
      <Lens color="amber" on={onChange ? link && activity : lit.amber} y={width / 2 - 1.17} />
    </>}
  </g>
}
