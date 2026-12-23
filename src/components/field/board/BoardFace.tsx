import { memo, useCallback, useLayoutEffect, useMemo, useRef, type ReactNode } from "react"
import * as mounted from "@/components/field/MountedParts"
import { DcConnector } from "@/components/field/DcConnector"
import { IcPackage } from "@/components/field/IcPackage"
import { Joystick } from "@/components/field/Joystick"
import type { JoystickDirection } from "@/components/field/joystick-input"
import { Jumper } from "@/components/field/Jumper"
import { PCB } from "@/components/field/PCB"
import { Pin } from "@/components/field/Pin"
import { PinHeader } from "@/components/field/PinHeader"
import { joystickAxes } from "@/components/field/joystick-input"
import { pinLabelPlacement } from "@/components/field/pin-label"
import { PushButton } from "@/components/field/PushButton"
import { SlideSwitch } from "@/components/field/SlideSwitch"
import { shine } from "@/components/field/smd-led-detail"
import { SmdLed } from "@/components/field/SmdLed"
import { SolderBridge } from "@/components/field/SolderBridge"
import { Soon } from "@/components/field/Soon"
import { TemporaryRibbon } from "@/components/field/TemporaryRibbon"
import { UsbConnector } from "@/components/field/UsbConnector"
import { ZeroOhmLink } from "@/components/field/ZeroOhmLink"
import { ZeroOhmSelector } from "@/components/field/ZeroOhmSelector"
import { capsOf, isWired, readControl, switchStops, turnControl, type PartStates, type Reading } from "@/schematic/boards/controls"
import { focusPlan, ledRoom, pinEmphasis } from "@/schematic/boards/focus"
import { assemblyHeader, placementLabel, postPins, type BoardLayout, type Placement, type Reservation } from "@/schematic/boards/model"
import { centeredSocket } from "@/schematic/boards/ports"
import { MODULE_MM } from "@/schematic/boards/core-module"
import { mirrorLayout, mirrorReading, mirrorShapes, mirrorSource } from "@/schematic/boards/mirror"
import { boardMarks } from "@/schematic/boards/printing"
import { workingProfile } from "@/schematic/boards/profile"
import { reservationArt } from "@/schematic/boards/reservations"
import { contactLabelsShown, indicatorLabelShown, partTier, scaleStep, textReadable, type Tier } from "@/schematic/detail"
import { beaconLength, focusedTier } from "@/schematic/focus"
import { rotateSide } from "@/schematic/geometry"
import { icPackageTier } from "@/schematic/ic-package"
import { transformerLeads } from "@/schematic/mounted-part"
import { uprightButton, uprightMark } from "@/schematic/boards/marking"
import type { BoardMark } from "@/schematic/boards/layout"
import { partLayout, readable, signedTurn, type CasePrint } from "@/schematic/part-label"
import { orientHeader, orientPlacement, type HeaderRotation } from "@/schematic/pin-header"
import { buttonPackages } from "@/schematic/push-button"
import { slidePackages } from "@/schematic/slide-switch"
import { LED_WIDTH_RATIO, smdLed } from "@/schematic/smd-led"
import type { ComponentDef, PartState } from "@/schematic/types"
import { MM_PER_CELL as pitch } from "@/schematic/usb-connectors"
import { DaughterBoard } from "./DaughterBoard"

const mm = (cells: number) => cells * pitch
const cellPixels = (px: number) => Math.round(px*pitch*1e8)/1e8
function isFixedLink(p: Placement) {
  return p.kind === "ZeroOhmLink" || p.kind === "ZeroOhmSelector" || p.kind === "SolderBridge"
}

function linkSpacing(layout: BoardLayout) {
  const links = layout.parts.filter(isFixedLink)
  return new Map<Placement,number>(links.map(p => {
    let limit = 4
    for (const other of links) if (p !== other) {
      limit = Math.min(limit,Math.max(Math.abs(p.x-other.x),Math.abs(p.y-other.y)))
    }
    return [p,limit]
  }))
}

type PinChoice = { ref: string; id: string }
type Selection = { inspect?: string; pin?: PinChoice; pick?: (pin?: PinChoice) => void }
type Turn = (next: Reading) => void
export type Lamps = { subscribe: (id: string, shine: (level: number) => void) => () => void }

type CapsProps = Selection & {
  source: ComponentDef
  part: Extract<Placement,{ kind: "Jumper" }>
  marks?: boolean
  tier: Tier
  rotation: HeaderRotation
  reading: number
  turn?: Turn
}

function Caps({ source, part, tier, rotation, reading, marks, turn, pin, pick }: CapsProps) {
  const { pattern, links, angle, mirror, postLabels, postLabelSize } = part
  const contacts = Object.fromEntries(!marks ? [] : links.flatMap((link,i) => {
    const contact = source.pins.find(p => p.id === postPins.get(link))
    return contact ? [[pattern === "Double" ? i+3 : 2, contact]] : []
  }))
  return <Jumper {...{ pattern, angle, mirror, postLabels, postLabelSize, tier, contacts }} value={capsOf(reading)} viewRotation={rotation}
    label={placementLabel(part,rotation)} selected={pin?.id} onSelect={id => pick?.(id ? { ref:part.ref,id } : undefined)}
    onChange={turn && (caps => turn(caps.reduce((mask,i) => mask | 1 << i-1,0)))} />
}

function Socket({ source, id, tier, value, rotation, turn }: { source: ComponentDef; id: string; tier: Tier; value: boolean; rotation: HeaderRotation; turn?: Turn }) {
  const flip = readable(rotation)
  const port = centeredSocket(source,id)
  const props = { g: mm, tier, keyboard: true, value, name: port.label, onChange: turn && (() => turn(!value)) }
  return port.type === "usb" ? <UsbConnector {...props} part={port} textScale={1} partText={(x,y) => flip ? `rotate(${flip} ${x} ${y})` : undefined} /> : <DcConnector {...props} part={port} />
}

function Lamp({ id, lamps, children }: { id: string; lamps: Lamps; children: ReactNode }) {
  const lamp = useRef<SVGGElement>(null)
  useLayoutEffect(() => lamps.subscribe(id,level => shine(lamp.current!,level)),[id,lamps])
  return <g ref={lamp} data-lamp={id}>{children}</g>
}

type BankProps = Selection & {
  mirror?: boolean
  contacts?: boolean
  source: ComponentDef
  rotation: HeaderRotation
  part: Extract<Placement,{ kind:"PinHeader" }>
  labels: boolean
  printed: readonly string[]
}

const HeaderBank = memo(function HeaderBank({ source, part: p, rotation, labels, printed, mirror, contacts, inspect, pin, pick }: BankProps) {
  const base = assemblyHeader(source,p)
  const turn = (rotation+(base.orientation === "Horizontal" ? mirror ? 90 : 270 : 0))%360 as HeaderRotation
  const header = orientHeader(base,turn,mirror)
  if (header.table && printed.length) {
    const cells = { ...header.table.labels }
    for (const contact of header.rows.flat()) if (printed.includes(contact.id)) cells[contact.id] = null
    header.table = { ...header.table,labels:cells }
  } else if (printed.length) header.unnamed = printed
  const placement = orientPlacement(p.placement ?? base.placement ?? "Side",turn)
  return <g transform={`rotate(${-rotation})`}>
    <PinHeader centered header={header} grid={pitch} selected={inspect ?? pin?.id} caption={p.showName === false ? "" : p.caption}
      placement={labels ? placement : "Printed"} contacts={contacts} onSelect={contacts ? next => pick?.(pin?.id === next.id ? undefined : { ref:p.ref,id:next.id }) : undefined} />
  </g>
})

type DeviceProps = Selection & {
  source: ComponentDef
  part: Exclude<Placement,{ kind: "PinHeader" }>
  rotation: HeaderRotation
  tier: Tier
  hit: number
  step: number
  labelled: boolean
  length?: number
  resolveLeads?: boolean
  print?: CasePrint
  reading: Reading
  contacts?: boolean
  mirror?: boolean
  onTurn?: (part: Placement, next: Reading) => void
  lamps?: Lamps
}

const Device = memo(function Device({ source, part: p, tier, rotation, hit, step, labelled, length, resolveLeads, print, pin, pick, reading, contacts, mirror, onTurn, lamps }: DeviceProps) {
  const value = !!reading
  const turn = onTurn && ((next: Reading) => onTurn(p,next))
  const choose = (id: string) => pick?.(pin?.id === id ? undefined : { ref:p.ref,id })
  const angle = p.angle ?? 0
  const name = p.ref.split(":").at(-1)!
  const label = placementLabel(p,rotation)
  switch (p.kind) {
    case "TemporaryRibbon":
      return <TemporaryRibbon pins={source.pins.filter(v => v.connector === name)}
        px={step} rotation={rotation} mirror={mirror} contacts={contacts} selected={pin?.id} onSelect={contacts ? choose : undefined} />
    case "Pin": {
      const contact = source.pins.find(item => item.id === p.bind)!
      const side = p.labelSide?.toLowerCase() as "left" | "right" | undefined
      const name = <Pin x={0} y={0} grid={pitch} kind={contact.kind} selected={contacts ? !!pin : undefined} labelOnly={!contacts}
        label={labelled ? contact.label || p.bind : ""} labelAt={pinLabelPlacement(rotateSide(side ?? contact.labelAt ?? "right",rotation))} pinId={p.bind} />
      if (!contacts) return <g transform={`rotate(${-rotation})`}>{name}</g>
      return <g transform={`rotate(${-rotation})`} data-pin={p.bind} aria-label={p.bind} role="button" aria-pressed={!!pin}
        tabIndex={0} className="group/pin cursor-pointer outline-none" onClick={() => choose(p.bind)}
        onKeyDown={event => {
          if (event.key !== "Enter" && event.key !== " ") return
          event.preventDefault()
          if (!event.repeat) choose(p.bind)
        }}>
        {name}
      </g>
    }
    case "UsbConnector":
    case "DcConnector":
      return <Socket rotation={rotation} source={source} id={p.bind} tier={tier} value={value} turn={turn} />
    case "PushButton":
      return <PushButton name={p.bind} part={{ ...buttonPackages[p.package], capColor:p.capColor }} angle={angle} tier={tier}
        label={label} print={p.print && uprightButton(p.package,angle+rotation,p.print)} value={value} minHitSize={hit} onChange={turn} />
    case "Joystick":
      return <g transform={`rotate(${-rotation})`}>
        <Joystick angle={rotation} value={(mirror ? mirrorReading(reading) : reading) as JoystickDirection} tier={tier} arrows showLabels
          labels={mirror ? { left: joystickAxes.right.label,right: joystickAxes.left.label } : undefined} onChange={turn && (next => turn(mirror ? mirrorReading(next) : next))} />
      </g>
    case "Jumper":
      return <Caps source={source} part={p} tier={tier} rotation={rotation} reading={Number(reading)} marks={contacts} turn={turn} pin={pin} pick={pick} />
    case "SlideSwitch":
      return <SlideSwitch {...slidePackages[p.package]} name={p.bind} angle={angle} viewRotation={rotation} mirror={p.mirror} tier={tier} label={label}
        names={switchStops(source,p.bind)} value={Number(reading)} onChange={turn} minHitSize={hit} />
    case "SolderBridge":
      return <SolderBridge width={p.width} height={p.height} angle={angle} mirror={p.mirror} pads={p.pads} tier={tier}
        value={value} minHitSize={hit} label={label} onChange={turn} />
    case "ZeroOhmLink":
      return <ZeroOhmLink width={p.width} height={p.height} angle={angle} value={value} print={p.print && { ...p.print,angle: signedTurn(-angle-rotation) }} tier={tier}
        minHitSize={hit} label={label} onChange={turn} />
    case "ZeroOhmSelector":
      return <ZeroOhmSelector width={p.width} height={p.height} angle={angle} mirror={p.mirror} value={value} print={p.print && { ...p.print,angle: signedTurn(-angle-rotation) }} tier={tier}
        minHitSize={hit} label={label} onChange={turn} />
    case "SmdLed": {
      const reach = length ?? p.length
      const part = smdLed({ x:0, y:0, id:p.bind, printed:true, angle, color:p.color, lengthMm:reach })
      const print = labelled && label ? partLayout(reach*LED_WIDTH_RATIO,reach,angle,label).print : null
      const lamp = { part, g: mm, tier, name: p.label?.text ?? p.bind, label: print ?? undefined }
      if (lamps) return <Lamp id={p.bind} lamps={lamps}><SmdLed {...lamp} /></Lamp>
      return <SmdLed {...lamp} level={Number(value)} button onChange={turn && (() => turn(!value))} />
    }
    case "IcPackage":
      return <IcPackage name={name} part={p} angle={angle} mirror={p.mirror} print={print} label={label} tier={tier} />
    default: {
      const props = { name, width:p.width, height:p.height!, tier, angle, mirror:!!p.mirror, color:p.color ?? "Auto", print, label }
      switch (p.kind) {
        case "ResistorArray": return <mounted.ResistorArray {...props} pins={p.pins as 4 | 8} />
        case "Transistor": return <mounted.Transistor {...props} pins={p.pins as 3 | 6} />
        case "Crystal": return <mounted.Crystal {...props} form={p.form!} />
        case "Transformer": return <mounted.Transformer {...props} resolveLeads={resolveLeads} />
        default: {
          const Component = mounted[p.kind]
          return <Component {...props} />
        }
      }
    }
  }
})

function naturalTier(p: Placement, px: number): Tier {
  if (p.kind === "PinHeader" || p.kind === "TemporaryRibbon" || p.kind === "Pin") return "full"
  return p.kind === "IcPackage" ? icPackageTier(p,px) : partTier(p.kind,cellPixels(px))
}

function legiblePrint(p: Placement, px: number, rotation: HeaderRotation, override?: BoardMark): CasePrint | undefined {
  if (p.kind === "PushButton" || p.kind === "ZeroOhmLink" || p.kind === "ZeroOhmSelector" || !("print" in p) || !p.print) return
  const { stamp,print } = uprightMark(p,rotation,override ?? p.print)
  return stamp && textReadable(stamp.size*px) ? print : undefined
}

const Area = memo(function Area({ model, area, px, rotation, mirror }: { model: string; area: Reservation; px: number; rotation: HeaderRotation; mirror?: boolean }) {
  const scale = Math.max(1,area.width/60,area.height/60)
  const art = reservationArt(model,area.ref)
  return <g data-reserved={area.ref} transform={`translate(${area.x} ${area.y}) rotate(${-rotation}) scale(${scale})`} pointerEvents="none">
    <Soon {...art} shapes={mirror ? mirrorShapes(art.shapes) : art.shapes} assembly name={area.name} label={area.label ?? ""}
      width={area.width/scale} height={area.height/scale} angle={((area.angle ?? 0)+rotation)%360} pxPerMm={px*scale} />
  </g>
})

function layer(p: Placement) {
  if (p.kind === "PinHeader" || p.kind === "TemporaryRibbon" || p.kind === "Pin") return 2
  if ("bind" in p || isFixedLink(p) || p.kind === "Joystick" || p.kind === "Jumper") return 3
  return 0
}

type PlateProps = { rotation: HeaderRotation; mirror?: boolean; layout: BoardLayout; name: string; step: number; labelled: boolean; selected?: boolean; select?: (selected: boolean) => void }

const Plate = memo(function Plate({ rotation, layout, name, step, labelled, mirror, selected, select }: PlateProps) {
  const profile = useMemo(() => workingProfile(layout),[layout])
  const printing = useMemo(() => boardMarks(layout.print),[layout])
  return <g transform={`scale(${1/step})`}>
    <PCB turn={rotation} mirror={mirror} profile={profile} printing={printing} contactLabels={labelled} name={name} pxPerMm={step} selected={selected} onSelect={select} />
  </g>
})

type FaceProps = Selection & {
  rotation: HeaderRotation
  mirror?: boolean
  focus: boolean
  layout: BoardLayout
  source: ComponentDef
  px: number
  selected?: boolean
  select?: (selected: boolean) => void
  states: PartStates
  change?: (id: string, state: PartState) => void
  showcase?: boolean
  contacts?: boolean
  lamps?: Lamps
}

export const BoardFace = memo(function BoardFace({ layout: board, source: definition, mirror, px, selected, select, rotation, focus, pin, pick, inspect, states, change, showcase, contacts = true, lamps }: FaceProps) {
  const now = useRef(states)
  useLayoutEffect(() => { now.current = states },[states])
  const turn = useCallback((p: Placement, next: Reading) => {
    for (const [id,state] of turnControl(p,definition,now.current,next)) change?.(id,state)
  },[definition,change])
  const layout = useMemo(() => mirror ? mirrorLayout(board,MODULE_MM.w) : board,[board,mirror])
  const source = useMemo(() => mirror ? mirrorSource(definition) : definition,[definition,mirror])
  const spacing = useMemo(() => linkSpacing(layout),[layout])
  const room = useMemo(() => ledRoom(layout),[layout])
  const parts = useMemo(() => layout.parts.toSorted((a,b) => layer(a)-layer(b)),[layout])
  const plan = useMemo(() => focus ? focusPlan(layout,source,px) : undefined,[layout,source,px,focus])
  const printed = useMemo(() => boardMarks(layout.print).flatMap(mark => mark.role === "contact" ? mark.pins : []),[layout])
  const cell = cellPixels(px)
  const step = scaleStep(px)
  const labels = contactLabelsShown(cell)
  const current = focus && pin ? layout.parts.find(p => p.ref === pin.ref) : undefined
  const overrides = layout.modelPrint?.[source.id]
  const device = (p: Placement) => {
    const emphasis = plan?.get(p.ref)
    const opacity = emphasis?.opacity ?? pinEmphasis(p,current,px)
    const selectedPin = p.ref === pin?.ref ? pin : undefined
    const led = p.kind === "SmdLed"
    return <g key={p.ref} data-ref={p.ref} data-part={p.kind} opacity={opacity} transform={`translate(${p.x} ${p.y})`}>
      {p.kind === "PinHeader" ?
        <HeaderBank part={p} source={source} rotation={rotation} labels={labels} mirror={mirror} contacts={contacts} printed={printed} pin={selectedPin} pick={pick} inspect={inspect} /> :
        opacity > 0 && <Device part={p} source={source} rotation={rotation} tier={focusedTier(naturalTier(p,px),emphasis)}
          hit={Math.min(spacing.get(p) ?? 4,24/step)} step={p.kind === "TemporaryRibbon" ? step : 1} labelled={led ? indicatorLabelShown(cell) : labels}
          length={led && focus ? beaconLength(p.length,px,room.get(p.ref)!) : undefined}
          resolveLeads={p.kind === "Transformer" ? transformerLeads(p.width,p.height!,cell) : undefined}
          print={legiblePrint(p,px,rotation,overrides?.[p.ref])} pin={selectedPin} pick={pick}
          reading={readControl(p,source,states)} contacts={contacts} mirror={mirror} onTurn={change && (showcase || isWired(p)) ? turn : undefined} lamps={led ? lamps : undefined} />}
    </g>
  }
  const surface = selected ? "color-mix(in srgb, var(--selection) calc(100% * var(--pcb-selection-opacity)), var(--card))" : "var(--card)"
  return <g textRendering="geometricPrecision" className="[&_text]:pointer-events-none" style={{ "--header-surface": surface } as React.CSSProperties}>
    <Plate rotation={rotation} mirror={mirror} layout={board} name={source.name} step={step} labelled={labels} selected={selected} select={select} />
    {layout.daughter && <DaughterBoard mirror={mirror} mount={layout.daughter} step={step} px={px} rotation={rotation} />}
    {parts.filter(p => !layer(p)).map(device)}
    {layout.soon.map(area => <Area key={area.ref} model={source.id} area={area} px={px} rotation={rotation} mirror={mirror} />)}
    {parts.filter(layer).map(device)}
  </g>
})
