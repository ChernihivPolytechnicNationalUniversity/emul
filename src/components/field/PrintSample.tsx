import { arduinoUno } from "@/schematic/components/arduino-uno"
import type { SilkMark } from "@/schematic/silkscreen"
import { PCB } from "./PCB"
import { PinHeader } from "./PinHeader"
import { boardProfiles } from "@/schematic/boards/pcb-examples"
import { headerExample } from "@/schematic/boards/pin-header-catalogue"
import { MM_PER_CELL as PITCH } from "@/schematic/usb-connectors"

const profile = boardProfiles["Arduino Uno"]
const firstPads = { IOH: [18.796, 2.54], IOL: [45.72, 2.54], POWER: [27.94, 50.8], AD: [50.8, 50.8] }
const banks = Object.entries(firstPads).map(([ref, [x, y]]) => {
  const header = headerExample(arduinoUno, ref)
  const pins = arduinoUno.pins.filter(p => p.connector === ref).toSorted((a, b) => a.x - b.x)
  return { header, x, y, pins }
})

export function PrintSample({ marks, px = 9, headers, names = true, window, label }: {
  marks: SilkMark[]
  px?: number
  headers?: boolean
  names?: boolean
  window?: [number, number, number, number]
  label: string
}) {
  const box = window ?? [-1, -1, profile.width + 2, profile.height + 2]
  return <svg role="img" aria-label={label} viewBox={box.join(" ")} width={box[2] * px} height={box[3] * px}
    className="mx-auto block h-auto max-w-full">
    <g transform={`scale(${1 / px})`}><PCB profile={profile} printing={marks} pxPerMm={px} name={label} /></g>
    {headers && banks.map(({ header, x, y, pins }) => <g key={header.ref} data-bank={header.ref}>
      <g transform={`translate(${x - PITCH / 2} ${y - PITCH / 2})`}>
        <PinHeader header={header} placement="Printed" grid={PITCH} />
      </g>
      {names && pins.map((pin, i) => pin.kind !== "gnd" && <text key={pin.id} fontSize={1.34} className="fill-foreground font-mono"
        textAnchor={pin.side === "top" ? "end" : "start"} dominantBaseline="central"
        transform={`translate(${x + i * PITCH} ${y + (pin.side === "top" ? 1.8 : -1.8)}) rotate(-90)`}>{pin.label}</text>)}
    </g>)}
  </svg>
}
