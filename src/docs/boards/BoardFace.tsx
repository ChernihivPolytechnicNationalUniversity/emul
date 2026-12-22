import { reservationArt } from "./reservations"
import { printingFor } from "./printing"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { smdLed, LED_WIDTH_RATIO } from "@/schematic/smd-led"
import { pinLabelPlacement } from "@/components/field/pin-label"
import { memo, useMemo, useState } from "react"
import { orientHeader, orientPlacement, type HeaderRotation } from "@/schematic/pin-header"
import { rotateSide } from "@/schematic/geometry"
import { TemporaryRibbon } from "@/components/field/TemporaryRibbon"
import { focusPlan, indicatorLength, pinEmphasis, type Emphasis } from "./focus"
import { DaughterBoard } from "./daughter"
import { PCB } from "@/components/field/PCB"
import { PinHeader } from "@/components/field/PinHeader"
import { Pin } from "@/components/field/Pin"
import { PushButton } from "@/components/field/PushButton"
import { SlideSwitch } from "@/components/field/SlideSwitch"
import { Joystick } from "@/components/field/Joystick"
import { joystickTier, type JoystickDirection } from "@/components/field/joystick-input"
import { Jumper } from "@/components/field/Jumper"
import { SolderBridge } from "@/components/field/SolderBridge"
import { ZeroOhmLink } from "@/components/field/ZeroOhmLink"
import { ZeroOhmSelector } from "@/components/field/ZeroOhmSelector"
import { IcPackage } from "@/components/field/IcPackage"
import { SmdLed } from "@/components/field/SmdLed"
import { smdLedTier } from "@/components/field/smd-led-detail"
import { UsbConnector } from "@/components/field/UsbConnector"
import { DcConnector } from "@/components/field/DcConnector"
import { Soon } from "@/components/field/Soon"
import * as mounted from "@/components/field/MountedParts"
import { icPackageTier } from "@/schematic/ic-package"
import { fixedLinkTier } from "@/schematic/fixed-link"
import { jumperTier } from "@/schematic/jumper"
import { mountedPrint, mountedTier, transformerLeads } from "@/schematic/mounted-part"
import { buttonPackages, buttonTier } from "@/schematic/push-button"
import { slidePackages, slideTier } from "@/schematic/slide-switch"

import { centeredSocket } from "./ports"
import { MM_PER_CELL as pitch } from "@/schematic/usb-connectors"
import type { ComponentDef } from "@/schematic/types"
import { assemblyHeader, postPins, type BoardLayout, type Placement, type Reservation } from "./model"
import { workingProfile } from "./profile"

const mm = (cells: number) => cells * pitch
const cellPixels = (px: number) => Math.round(px*pitch*1e8)/1e8
type Labelled = Extract<Placement,{kind:"PushButton" | "SmdLed" | "SlideSwitch" | "SolderBridge"}>

function caption(p: Labelled, text: string, rotation: HeaderRotation): PartLabelSpec {
  const angle = p.labelAngle ?? 0
  const turn = (angle+rotation)%360
  return { text:p.legend ?? text, size:p.kind === "SmdLed" ? 1 : 1.15, side:p.labelSide ?? "bottom",
    angle:angle+(turn === 90 || turn === 180 ? 180 : 0), gap:.4, offset:0 }
}

function initial(source: ComponentDef, id: string) {
  const device = source.parts.find(d => d.id === id)
  return !!device && "initial" in device && !!device.initial?.on
}

function initialState(source: ComponentDef, p: Placement, lit?: string) {
  if ("active" in p) return p.active
  if (p.kind === "SmdLed" && p.bind === lit) return true
  if (!("bind" in p) || !p.bind) return false
  const on = initial(source,p.bind)
  return p.kind === "SolderBridge" && p.pads === 3 ? !on : on
}

function isFixedLink(p: Placement) {
  return p.kind === "ZeroOhmLink" || p.kind === "ZeroOhmSelector" || p.kind === "SolderBridge"
}

function linkSpacing(layout: BoardLayout) {
  const links = layout.parts.filter(isFixedLink)
  return new Map(links.map(p => {
    let limit = 4
    for (const other of links) if (p !== other) {
      limit = Math.min(limit,Math.max(Math.abs(p.x-other.x),Math.abs(p.y-other.y)))
    }
    return [p,limit]
  }))
}

type PinChoice = { ref: string; id: string }
type Selection = { lit?: string; inspect?: string; pin?: PinChoice; pick: (pin?: PinChoice) => void }
type Props = { source: ComponentDef; part: Placement; px: number; rotation: HeaderRotation }

const postNames: Record<string,string[]> = {
  JMP4_1:["A","PG2","KEY JMP"], JMP4_2:["B","PG3"], JMP4_3:["C","PD4"],
  JMP4_4:["D","PD5"], JMP4_5:["CTR","PI11"], JMP6:["WAKEUP","PA0"],
  JMP3_1:["PB6","LED1","LED JMP"], JMP3_2:["PB7","LED2"], JMP3_3:["PH4","LED3"], JMP3_4:["PI8","LED4"],
  JMP2_1:["PA9","TXD","USART1 JMP"], JMP2_2:["PA10","RXD"], JMP2_3:["PA11","CTS"], JMP2_4:["PA12","RTS"],
}

function Caps({ source, part, px, rotation, pin, pick }: Props & Selection & { part: Extract<Placement,{ kind: "Jumper" }> }) {
  const [fitted, setFitted] = useState(() => part.links.flatMap((id,i) => initial(source,id) ? [i+1] : []))
  const double = part.pattern === "Double"
  const contacts = Object.fromEntries(part.links.flatMap((link,i) => {
    const pin = source.pins.find(p => p.id === postPins.get(link))
    return pin ? [[double ? i+3 : 2, pin]] : []
  }))
  const dual = part.pattern === "Dual selector"
  const names = postNames[part.links[0]]
  return <Jumper pattern={part.pattern} angle={dual ? 180 : part.angle} mirror={dual} boardRotation={rotation}
      pairLabels={names ? { left:names[0], right:names[1], title:names[2] } : undefined}
      selector={dual ? { posts: ["PB8","PB9","A5","A4","PF6","PF7"], size: 1.016 } : undefined}
      tier={jumperTier(px*pitch)} fitted={fitted}
      onChange={setFitted} contacts={contacts} selected={pin?.id} onSelect={id => pick(id ? { ref:part.ref,id } : undefined)}
      legends={double ? { rail: "3.3V", left: "VBAT", right: "VREF+", size: 1 } : undefined} />
}

function Socket({ source, id, cellPx }: { source: ComponentDef; id: string; cellPx: number }) {
  const [plugged, setPlugged] = useState(() => initial(source,id))
  const port = centeredSocket(source,id)
  const props = { g: mm, cellPx, keyboard: true, plugged, title: port.label, onToggle: () => setPlugged(!plugged) }
  return port.type === "usb" ?
    <UsbConnector {...props} part={port} textScale={1} partText={() => undefined} /> :
    <DcConnector {...props} part={port} />
}

type BankProps = Selection & {
  source: ComponentDef
  rotation: HeaderRotation
  part: Extract<Placement,{ kind:"PinHeader" }>
  labels: boolean
  printed: readonly string[]
}

const HeaderBank = memo(function HeaderBank({ source, part: p, rotation, labels, printed, inspect, pin, pick }: BankProps) {
  const base = assemblyHeader(source,p)
  const turn = (rotation+(base.orientation === "Horizontal" ? 270 : 0))%360 as HeaderRotation
  const header = orientHeader(base,turn)
  if (header.table && printed.length) {
    const cells = { ...header.table.labels }
    for (const contact of header.rows.flat()) if (printed.includes(contact.id)) cells[contact.id] = null
    header.table = { ...header.table,labels:cells }
  }
  const placement = orientPlacement(p.placement ?? base.placement ?? "Side",turn)
  return <g transform={`rotate(${-rotation})`}>
    <PinHeader centered header={header} grid={pitch} selected={inspect ?? pin?.id} caption={p.showName === false ? "" : p.caption}
      placement={labels ? placement : "Printed"} onSelect={next => pick(pin?.id === next.id ? undefined : { ref:p.ref,id:next.id })} />
  </g>
})

const Device = memo(function Device({ source, part: p, px, rotation, focus, pin, pick, lit, emphasis, spacing }: Props & Selection & { part: Exclude<Placement,{ kind:"PinHeader" }>; focus: boolean; emphasis?: Emphasis; spacing?: number }) {
  const [active, setActive] = useState(() => initialState(source,p,lit))
  const [direction, setDirection] = useState<JoystickDirection>("neutral")
  const choose = (id: string) => pick(pin?.id === id ? undefined : { ref:p.ref,id })
  const cell = cellPixels(px)
  const angle = p.angle ?? 0
  const name = p.ref.split(":").at(-1)!
  const hit = Math.min(spacing ?? 4,24/px)
  const zero = { angle: 0, scale: 90 }
  switch (p.kind) {
    case "TemporaryRibbon":
      return <TemporaryRibbon pins={source.pins.filter(v => v.connector === "P15")}
        px={px} rotation={rotation} selected={pin?.id} onSelect={choose} />
    case "Pin": {
      const contact = source.pins.find(item => item.id === p.bind)!
      const side = source.id === "arduino-uno" ? "right" : contact.labelAt
      return <g transform={`rotate(${-rotation})`} data-pin={p.bind} aria-label={p.bind} role="button" aria-pressed={!!pin}
        tabIndex={0} className="group/pin cursor-pointer outline-none" onClick={() => choose(p.bind)}
        onKeyDown={event => {
          if (event.key !== "Enter" && event.key !== " ") return
          event.preventDefault()
          if (!event.repeat) choose(p.bind)
        }}>
        <Pin x={0} y={0} grid={pitch} kind={contact.kind} selected={!!pin} label={cell >= 6 ? contact.label || p.bind : ""}
          labelAt={pinLabelPlacement(rotateSide(side ?? "right",rotation))} pinId={p.bind} />
      </g>
    }
    case "UsbConnector":
    case "DcConnector":
      return <Socket source={source} id={p.bind} cellPx={cell} />
    case "PushButton":
      return <PushButton name={p.bind} part={{ ...buttonPackages[p.package], capColor: p.blue ? "Blue" : ["Uno","Nano"].includes(p.package) ? "Ivory" : "Ink" }}
        angle={angle} tier={buttonTier(cell)} label={caption(p,p.bind,rotation)} pressed={active} minHitSize={hit} onPressChange={setActive} />
    case "Joystick":
      return <g transform={`rotate(${-rotation})`}>
        <Joystick rotation={rotation} direction={direction} tier={joystickTier(cell)} onChange={setDirection} arrows showLabels />
      </g>
    case "Jumper":
      return <Caps source={source} part={p} px={px} rotation={rotation} pin={pin} pick={pick} />
    case "SlideSwitch":
      return <SlideSwitch {...slidePackages[p.bind]} name={p.bind} tier={slideTier(cell)} label={caption(p,p.bind,rotation)}
        active={active} onChange={setActive} minHitSize={hit} />
    case "SolderBridge":
      return <SolderBridge width={p.width} height={p.height} angle={angle} pads={p.pads} tier={fixedLinkTier("solder",cell)}
        active={active} minHitSize={hit}
        label={"bind" in p ? caption(p,p.bind,rotation) : undefined}
        onChange={setActive} />
    case "ZeroOhmLink":
      return <ZeroOhmLink width={p.width} height={p.height} angle={angle} fitted={active} zero={zero} tier={fixedLinkTier("link",cell)}
        minHitSize={hit} onChange={setActive} />
    case "ZeroOhmSelector":
      return <ZeroOhmSelector width={p.width} height={p.height} angle={angle} right={active} zero={zero} tier={fixedLinkTier("selector",cell)}
        minHitSize={hit} onChange={setActive} />
    case "SmdLed": {
      const text = p.legend ?? p.bind.replace(/^(RX|TX)LED$/, "$1")
      const length = focus ? indicatorLength(p,px) : p.width
      const tier = smdLedTier(cell)
      const label = partLayout(length*LED_WIDTH_RATIO,length,angle,caption(p,text,rotation)).print
      const part = smdLed({ x: 0, y: 0, id: p.bind, printed: true, angle, color: p.color, lengthMm: length })
      return <SmdLed part={part} g={mm} level={Number(active)} tier={tier} title={p.bind} onToggle={() => setActive(!active)}
        previewLabel={text + " light preview"} caption={cell >= 8 && label ? label : undefined} />
    }
    case "IcPackage": {
      const first = name === "U1" && source.id.startsWith("weact-") ?
        "STM32" + (source.id.endsWith("f411") ? "F411CE" : source.id.slice(-6).toUpperCase()) + "U6" : p.mark
      const mark = first ? { first, second: p.second ?? "", angle: focus ? -rotation-angle : p.printAngle ?? 0, scale: 95 } : undefined
      return <IcPackage name={name} part={p} angle={angle} mark={mark} tier={emphasis?.tier ?? icPackageTier(p,px)} />
    }
    default: {
      const tier = emphasis?.tier ?? mountedTier(p.kind,cell)
      const print = p.mark ? { first: p.mark, second: p.second ?? "", angle: p.printAngle ?? 0, scale: 95 } : undefined
      const mark = print && tier === "full" && (mountedPrint(p.kind,p.width,p.height ?? p.width,false,print)?.size ?? 0)*px >= 7 ? print : undefined
      const props = { name, width: p.width, height: p.height!, tier, angle, mirror: false, color: p.color ?? "Auto", mark }
      switch (p.kind) {
        case "ResistorArray": return <mounted.ResistorArray {...props} pins={p.pins as 4 | 8} />
        case "Transistor": return <mounted.Transistor {...props} pins={p.pins as 3 | 6} />
        case "Crystal": return <mounted.Crystal {...props} form={p.form!} />
        case "Transformer": return <mounted.Transformer {...props} resolveLeads={transformerLeads(p.width,p.height!,cell)} />
        default: {
          const Component = mounted[p.kind]
          return <Component {...props} />
        }
      }
    }
  }
})

function Area({ model, area, px, rotation }: { model: string; area: Reservation; px: number; rotation: HeaderRotation }) {
  const scale = Math.max(1,area.width/60,area.height/60)
  return <g data-reserved={area.ref} transform={`translate(${area.x} ${area.y}) rotate(${-rotation}) scale(${scale})`} pointerEvents="none">
    <Soon {...reservationArt(model,area.ref)} assembly accessibleName={area.label} label={area.caption ?? ""}
      width={area.width/scale} height={area.height/scale} angle={((area.angle ?? 0)+rotation)%360} pxPerMm={px*scale} />
  </g>
}

function layer(p: Placement) {
  if (p.kind === "PinHeader" || p.kind === "TemporaryRibbon" || p.kind === "Pin") return 2
  if ("bind" in p || isFixedLink(p) || p.kind === "Joystick" || p.kind === "Jumper") return 3
  return 0
}

type FaceProps = Selection & { rotation: HeaderRotation; focus: boolean; layout: BoardLayout; source: ComponentDef; px: number; selected: boolean; select: (selected: boolean) => void }

export const BoardFace = memo(function BoardFace({ layout, source, px, selected, select, rotation, focus, pin, pick, lit, inspect }: FaceProps) {
  const profile = useMemo(() => workingProfile(layout),[layout])
  const spacing = useMemo(() => linkSpacing(layout),[layout])
  const parts = useMemo(() => layout.parts.toSorted((a,b) => layer(a)-layer(b)),[layout])
  const plan = useMemo(() => focus ? focusPlan(layout,source,px) : undefined,[layout,source,px,focus])
  const printing = printingFor(layout)
  const printed = useMemo(() => printing.flatMap(mark => mark.role === "contact" ? mark.pins : []),[printing])
  const labels = cellPixels(px) >= 6
  const current = focus && pin ? layout.parts.find(p => p.ref === pin.ref) : undefined
  const device = (p: Placement) => {
    const emphasis = plan?.get(p.ref)
    const opacity = emphasis?.opacity ?? pinEmphasis(p,current,px)
    const selectedPin = p.ref === pin?.ref ? pin : undefined
    return <g key={p.ref} data-ref={p.ref} data-part={p.kind} opacity={opacity} transform={`translate(${p.x} ${p.y})`}>
      {p.kind === "PinHeader" ?
        <HeaderBank part={p} source={source} rotation={rotation} labels={labels} printed={printed} pin={selectedPin} pick={pick} inspect={inspect} /> :
        opacity > 0 && <Device part={p} source={source} px={px} rotation={rotation} focus={focus} emphasis={emphasis} spacing={spacing.get(p)}
          pin={selectedPin} pick={pick} lit={lit} />}
    </g>
  }
  const surface = selected ? "color-mix(in srgb, var(--selection) calc(100% * var(--pcb-selection-opacity)), var(--card))" : "var(--card)"
  return <g style={{ "--header-surface": surface } as React.CSSProperties}>
    <g transform={`scale(${1/px})`}>
      <PCB profile={profile} printing={printing} contactLabels={labels} label={source.name} pxPerMm={px} selected={selected} onSelectionChange={select} />
    </g>
    {layout.daughter && <DaughterBoard mount={layout.daughter} px={px} rotation={rotation} />}
    {parts.filter(p => !layer(p)).map(device)}
    {layout.soon.map(area => <Area key={area.ref} model={source.id} area={area} px={px} rotation={rotation} />)}
    {parts.filter(layer).map(device)}
  </g>
})
