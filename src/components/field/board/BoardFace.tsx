import { memo, useCallback, useLayoutEffect, useMemo, useRef } from "react"
import * as mounted from "@/components/field/MountedParts"
import { AddressableLed } from "@/components/field/AddressableLed"
import { DcConnector } from "@/components/field/DcConnector"
import type { GlassPart } from "@/components/field/DisplayGlass"
import { DisplayPanel } from "@/components/field/DisplayPanel"
import { FfcTail } from "@/components/field/FfcTail"
import { GasSensor } from "@/components/field/GasSensor"
import { InstrumentCase } from "@/components/field/InstrumentCase"
import { Membrane } from "@/components/field/Membrane"
import { MembraneKey } from "@/components/field/MembraneKey"
import { SealedProbe } from "@/components/field/SealedProbe"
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
import { SmdLed } from "@/components/field/SmdLed"
import { SolderBridge } from "@/components/field/SolderBridge"
import { Soon } from "@/components/field/Soon"
import { TemporaryRibbon } from "@/components/field/TemporaryRibbon"
import { PushEncoder } from "@/components/field/PushEncoder"
import { Trimmer } from "@/components/field/Trimmer"
import { UltrasonicTransducer } from "@/components/field/UltrasonicTransducer"
import { UsbConnector } from "@/components/field/UsbConnector"
import { ZeroOhmLink } from "@/components/field/ZeroOhmLink"
import { ZeroOhmSelector } from "@/components/field/ZeroOhmSelector"
import { capsOf, readControl, switchStops, turnControl, type PartStates, type Patch, type Reading } from "@/schematic/boards/controls"
import { focusPlan, ledRoom, pinEmphasis } from "@/schematic/boards/focus"
import { placementLabel, postPins, type BoardLayout, type Placement, type Reservation } from "@/schematic/boards/layout"
import { seenHeader } from "@/schematic/boards/headers"
import { centeredSocket } from "@/schematic/boards/ports"
import { MODULE_MM } from "@/schematic/boards/core-module"
import { mirrorLayout, mirrorReading, mirrorShapes, mirrorSource } from "@/schematic/boards/mirror"
import { boardMarks } from "@/schematic/boards/printing"
import { workingProfile } from "@/schematic/boards/profile"
import { reservationArt } from "@/schematic/boards/reservations"
import { contactLabelsShown, indicatorLabelShown, nextScaleStep, partTier, scaleStep, textReadable, type Tier } from "@/schematic/detail"
import { beaconLength, focusedTier } from "@/schematic/focus"
import { rotateSide } from "@/schematic/geometry"
import { icPackageTier } from "@/schematic/ic-package"
import { transformerLeads } from "@/schematic/mounted-part"
import { uprightButton, uprightMark } from "@/schematic/boards/marking"
import type { BoardMark } from "@/schematic/boards/layout"
import { partLayout, readable, signedTurn, type CasePrint } from "@/schematic/part-label"
import type { HeaderRotation } from "@/schematic/pin-header"
import { buttonPackages } from "@/schematic/push-button"
import { sheets } from "@/schematic/membrane"
import { slideCases } from "@/schematic/slide-switch"
import { zeroPrint, type ZeroMark } from "@/schematic/fixed-link"
import { fieldDetail } from "@/components/field/detail"
import { ledBody, smdLed } from "@/schematic/smd-led"
import type { ComponentDef, PartDef, PartState } from "@/schematic/types"
import { encoderSize, type EncoderValue } from "@/schematic/push-encoder"
import { trimmerPackages } from "@/schematic/trimmer"
import { MM_PER_CELL as pitch } from "@/schematic/usb-connectors"
import { cellPixels } from "./board-scale"
import { DaughterBoard } from "./DaughterBoard"
import type { LiveFeed } from "@/components/field/live-feed"
import type { Lamps } from "@/components/field/smd-led-detail"

const mm = (cells: number) => cells * pitch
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

type CapsProps = Selection & {
  source: ComponentDef
  part: Extract<Placement,{ kind: "Jumper" }>
  marks?: boolean
  tier: Tier
  rotation: HeaderRotation
  mirrored?: boolean
  reading: number
  turn?: Turn
}

function Caps({ source, part, tier, rotation, mirrored, reading, marks, turn, pin, pick }: CapsProps) {
  const { pattern, links, angle, mirror, postLabels, postLabelSize } = part
  const pinOf = (id: string | undefined) => source.pins.find(p => p.id === id)
  const contacts = Object.fromEntries(!marks ? [] : part.posts ? part.posts.map((id,i) => [i+1,pinOf(id)!]) : links.flatMap((link,i) => {
    const contact = pinOf(postPins.get(link))
    return contact ? [[pattern === "Double" ? i+3 : 2, contact]] : []
  }))
  return <Jumper name={part.ref.split(":").at(-1)} {...{ pattern, angle, mirror, postLabels, postLabelSize, tier, contacts }} value={capsOf(reading)} viewRotation={rotation} viewMirror={mirrored}
    label={placementLabel(part,rotation,mirrored)} selected={pin?.id} onSelect={id => pick?.(id ? { ref:part.ref,id } : undefined)}
    onChange={turn && (caps => turn(caps.reduce((mask,i) => mask | 1 << i-1,0)))} />
}

function Socket({ source, id, tier, value, rotation, turn }: { source: ComponentDef; id: string; tier: Tier; value: boolean; rotation: HeaderRotation; turn?: Turn }) {
  const flip = readable(rotation)
  const port = centeredSocket(source,id)
  const props = { g: mm, tier, keyboard: true, value, name: port.label, onChange: turn && (() => turn(!value)) }
  return port.type === "usb" ? <UsbConnector {...props} part={port} textScale={1} partText={(x,y) => flip ? `rotate(${flip} ${x} ${y})` : undefined} /> : <DcConnector {...props} part={port} />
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
  const { header,placement } = seenHeader(source,p,rotation,mirror)
  if (header.table && printed.length) {
    const cells = { ...header.table.labels }
    for (const contact of header.rows.flat()) if (printed.includes(contact.id)) cells[contact.id] = null
    header.table = { ...header.table,labels:cells }
  } else if (printed.length) header.unnamed = printed
  return <g transform={`rotate(${-rotation})`}>
    <PinHeader centered viewRotation={rotation} viewMirror={mirror} header={header} grid={pitch} selected={inspect ?? pin?.id} caption={p.showName === false ? "" : p.caption}
      placement={labels ? placement : "Printed"} contacts={contacts} onSelect={contacts ? next => pick?.(pin?.id === next.id ? undefined : { ref:p.ref,id:next.id }) : undefined} />
  </g>
})

const grips = new Set<Placement["kind"]>(["PushButton","SlideSwitch","SolderBridge","ZeroOhmLink","ZeroOhmSelector","Trimmer","PushEncoder"])

function gripSize(p: Placement, px: number, spacing = 4) {
  if (!grips.has(p.kind)) return
  const { width,height } = p.kind === "PushButton" ? buttonPackages[p.package] : p.kind === "SlideSwitch" ? slideCases[p.package] : p.kind === "Trimmer" ? trimmerPackages[p.package] : p.kind === "PushEncoder" ? encoderSize(p.shaft) : p as { width: number; height: number }
  const size = Math.min(spacing,24/px)
  return size > Math.min(width,height) ? size : undefined
}

const ribbonScale = (px: number) => fieldDetail(pitch,px,1).labels ? Infinity : 0

type DeviceProps = Selection & {
  source: ComponentDef
  part: Exclude<Placement,{ kind: "PinHeader" }>
  rotation: HeaderRotation
  tier: Tier
  hit?: number
  ribbonPx?: number
  zero?: ZeroMark
  labelled: boolean
  growth?: number
  resolveLeads?: boolean
  print?: CasePrint
  reading: Reading
  contacts?: boolean
  mirror?: boolean
  onTurn?: (part: Placement, next: Reading) => void
  lamps?: LiveFeed
  lampsByHand?: boolean
}

const unpowered: Lamps = {
  subscribe(_, shine) {
    shine(0)
    return () => {}
  },
}

const Device = memo(function Device({ source, part: p, tier, rotation, hit, ribbonPx = 0, zero, labelled, growth, resolveLeads, print, pin, pick, reading, contacts, mirror, onTurn, lamps, lampsByHand }: DeviceProps) {
  const value = !!reading
  const turn = onTurn && ((next: Reading) => onTurn(p,next))
  const choose = (id: string) => pick?.(pin?.id === id ? undefined : { ref:p.ref,id })
  const angle = p.angle ?? 0
  const name = p.ref.split(":").at(-1)!
  const label = placementLabel(p,rotation,mirror)
  switch (p.kind) {
    case "TemporaryRibbon":
      return <TemporaryRibbon pins={source.pins.filter(v => v.connector === name)}
        px={ribbonPx} rotation={rotation} mirror={mirror} contacts={contacts} selected={pin?.id} onSelect={contacts ? choose : undefined} />
    case "Pin": {
      const contact = source.pins.find(item => item.id === p.bind)!
      const side = p.labelSide?.toLowerCase() as "left" | "right" | undefined
      const name = <Pin x={0} y={0} grid={pitch} kind={contact.kind} selected={contacts ? !!pin : undefined} labelOnly={!contacts}
        label={labelled ? contact.label || p.bind : ""} labelAt={pinLabelPlacement(rotateSide(side ?? contact.labelAt ?? "right",rotation))} pinId={p.bind} />
      if (!contacts) return <g transform={`rotate(${-rotation})`}>{name}</g>
      return <g transform={`rotate(${-rotation})`} data-pin={p.bind} aria-label={[...new Set([p.bind,contact.label])].filter(Boolean).join(", ")} role="button" aria-pressed={!!pin}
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
      return <Caps source={source} part={p} tier={tier} rotation={rotation} mirrored={mirror} reading={Number(reading)} marks={contacts} turn={turn} pin={pin} pick={pick} />
    case "SlideSwitch":
      return <SlideSwitch {...slideCases[p.package]} name={p.bind} angle={angle} viewRotation={rotation} mirror={p.mirror} tier={tier} label={label}
        names={switchStops(source,p.bind)} value={Number(reading)} onChange={turn} minHitSize={hit} />
    case "SolderBridge":
      return <SolderBridge name={name} width={p.width} height={p.height} angle={angle} mirror={p.mirror} pads={p.pads} tier={tier}
        value={value} minHitSize={hit} label={label} onChange={turn} />
    case "ZeroOhmLink":
      return <ZeroOhmLink name={name} width={p.width} height={p.height} angle={angle} value={value} print={zero} tier={tier}
        minHitSize={hit} label={label} onChange={turn} />
    case "ZeroOhmSelector":
      return <ZeroOhmSelector name={name} width={p.width} height={p.height} angle={angle} mirror={p.mirror} value={value} print={zero} tier={tier}
        minHitSize={hit} label={label} onChange={turn} />
    case "SmdLed": {
      const { width,height } = ledBody(p.length)
      const part = smdLed({ x:0, y:0, id:p.bind, printed:true, angle, color:p.color, lengthMm:height, widthMm:width })
      const print = labelled && label ? partLayout(width,height,angle,label).print : null
      const lamp = { part, g: mm, tier, name: p.label?.text ?? p.bind, label: print ?? undefined, growth: growth ?? 1 }
      if (lampsByHand) return <SmdLed {...lamp} level={Number(value)} button onChange={turn && (() => turn(!value))} />
      return <SmdLed {...lamp} lamps={lamps ?? unpowered} />
    }
    case "AddressableLed": {
      const pixel = source.parts.find(d => d.id === p.bind) as Extract<PartDef,{ type: "pixel" }>
      return <AddressableLed name={pixel.label} package={p.package} angle={angle} mirror={p.mirror} tier={tier} label={label} index={pixel.index} feed={lamps} />
    }
    case "UltrasonicTransducer":
      return <UltrasonicTransducer name={name} package={p.package} angle={angle} tier={tier} label={label} />
    case "GasSensor":
      return <GasSensor name={name} package={p.package} plastic={p.plastic} angle={angle} tier={tier} label={label} />
    case "Trimmer":
      return <Trimmer name={p.bind} package={p.package} value={Number(reading)} angle={angle} tier={tier} label={label} minHitSize={hit} onChange={turn} />
    case "PushEncoder":
      return <PushEncoder name={p.ref} shaft={p.shaft} detents={p.detents} value={reading as EncoderValue} angle={angle} tier={tier} label={label} minHitSize={hit} onChange={turn} />
    case "DisplayPanel": {
      const glass = source.parts.find(d => d.id === p.bind) as GlassPart
      return <DisplayPanel name={glass.label} package={p.package} tier={tier} label={label} picture={glass} feed={lamps} onTouch={turn} />
    }
    case "FfcTail":
      return <FfcTail name={name} cable={p.cable} tier={tier} label={label} />
    case "SealedProbe":
      return <SealedProbe name={name} cable={p.cable} socket={p.socket} tier={tier} label={label} />
    case "Membrane":
      return <Membrane name={name} {...sheets[p.package]} cable={p.cable} tier={tier} label={label} />
    case "MembraneKey":
      return <MembraneKey name={source.parts.find(d => d.id === p.bind)!.label} width={p.width} height={p.height} legend={p.legend} value={value} viewRotation={rotation}
        tier={tier} label={label} onChange={turn} />
    case "InstrumentCase":
      return <InstrumentCase name={name} width={p.width} height={p.height} mirror={p.mirror} viewRotation={rotation} channels={p.channels} print={print} tier={tier} label={label} />
    case "IcPackage":
      return <IcPackage name={name} part={p} angle={angle} mirror={p.mirror} print={print} label={label} tier={tier} />
    default: {
      const props = { name, width:p.width, height:p.height!, tier, angle, mirror:!!p.mirror, color:p.color ?? "Auto", print, label }
      switch (p.kind) {
        case "ResistorArray": return <mounted.ResistorArray {...props} pins={p.pins as 4 | 8} />
        case "Transistor": return <mounted.Transistor {...props} pins={p.pins as 3 | 6} />
        case "Crystal": return <mounted.Crystal {...props} form={p.form!} />
        case "Inductor": return <mounted.Inductor {...props} core={p.core} />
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

function markOf(p: Placement, rotation: HeaderRotation, override?: BoardMark) {
  if (p.kind === "PushButton" || !("print" in p) || !p.print) return
  if (p.kind === "ZeroOhmLink" || p.kind === "ZeroOhmSelector") {
    const zero = { ...p.print,angle: signedTurn(-(p.angle ?? 0)-rotation) }
    const size = (right: boolean) => zeroPrint(p,p.kind === "ZeroOhmSelector" ? right : undefined,zero).size
    return { size,zero }
  }
  const { stamp,print } = uprightMark(p,rotation,override ?? p.print)
  return stamp && { size: () => stamp.size,print }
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
  early?: boolean
  namesDrawn?: boolean
  namesReachable?: boolean
  selected?: boolean
  select?: (selected: boolean) => void
  states: PartStates
  change?: (id: string, state: PartState) => void
  mayTurn?: (patches: readonly Patch[]) => boolean
  contacts?: boolean
  lamps?: LiveFeed
  lampsByHand?: boolean
}

export const BoardFace = memo(function BoardFace({ layout: board, source: definition, mirror, px, early, namesDrawn, namesReachable, selected, select, rotation, focus, pin, pick, inspect, states, change, mayTurn, contacts = true, lamps, lampsByHand }: FaceProps) {
  const now = useRef(states)
  useLayoutEffect(() => { now.current = states },[states])
  const turn = useCallback((p: Placement, next: Reading) => {
    const patches = turnControl(p,definition,now.current,next)
    if (mayTurn && !mayTurn(patches)) return
    for (const [id,state] of patches) change?.(id,state)
  },[definition,change,mayTurn])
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
  const caps = useMemo(() => focus ? focusPlan(layout,source,step) : undefined,[layout,source,step,focus])
  const mounts = useMemo(() => focus && early ? focusPlan(layout,source,nextScaleStep(step)) : plan,[layout,source,step,focus,early,plan])
  const overrides = layout.modelPrint?.[source.id]
  const marked = useMemo(() => new Map(parts.map(p => [p.ref,markOf(p,rotation,overrides?.[p.ref])])),[parts,rotation,overrides])
  const legible = (ref: string, right: boolean, tier: Tier) => {
    const mark = marked.get(ref)
    return tier === "full" && mark && textReadable(mark.size(right)*step) ? { print: mark.print,zero: mark.zero } : undefined
  }
  const drawn = useMemo(() => new Map(parts.map(p => [p.ref,{
    tier: naturalTier(p,step),
    hit: gripSize(p,step,spacing.get(p)),
    ribbonPx: p.kind === "TemporaryRibbon" ? ribbonScale(step) : undefined,
    resolveLeads: p.kind === "Transformer" ? transformerLeads(p.width,p.height!,cellPixels(step)) : undefined,
  }])),[parts,step,spacing])
  const current = focus && pin ? layout.parts.find(p => p.ref === pin.ref) : undefined
  const bank = (p: Extract<Placement,{ kind:"PinHeader" }>, named: boolean, selectedPin?: PinChoice) =>
    <HeaderBank part={p} source={source} rotation={rotation} labels={named} mirror={mirror} contacts={contacts} printed={printed} pin={selectedPin} pick={pick} inspect={inspect} />
  const device = (p: Placement) => {
    const emphasis = plan?.get(p.ref)
    const opacity = emphasis?.opacity ?? pinEmphasis(p,current,px)
    const selectedPin = p.ref === pin?.ref ? pin : undefined
    const led = p.kind === "SmdLed"
    const live = led || p.kind === "DisplayPanel" || p.kind === "AddressableLed"
    const { tier: natural,...marks } = drawn.get(p.ref)!
    const tier = focusedTier(natural,caps?.get(p.ref))
    const reading = readControl(p,source,states)
    return <g key={p.ref} data-ref={p.ref} data-part={p.kind} opacity={opacity} transform={`translate(${p.x} ${p.y})`}>
      {p.kind === "PinHeader" ?
        early ? <>
          {!labels && bank(p,false,selectedPin)}
          {(labels || namesDrawn) && <g key="named" aria-hidden={!labels || undefined} opacity={labels ? undefined : 0} className={labels && namesReachable ? undefined : "[interactivity:inert]"}>{bank(p,true,selectedPin)}</g>}
        </> : bank(p,labels,selectedPin) :
        (mounts?.get(p.ref)?.opacity ?? 1) > 0 && <Device part={p} source={source} rotation={rotation} {...marks} {...legible(p.ref,!!reading,tier)} tier={tier}
          labelled={led ? indicatorLabelShown(cell) : p.kind === "Pin" && labels}
          growth={p.kind === "SmdLed" && focus ? beaconLength(p.length,px,room.get(p.ref)!)/p.length : undefined}
          pin={selectedPin} pick={pick}
          reading={reading} contacts={contacts} mirror={mirror} onTurn={change ? turn : undefined} lamps={live ? lamps : undefined} lampsByHand={led && lampsByHand} />}
    </g>
  }
  const surface = selected ? "color-mix(in srgb, var(--selection) calc(100% * var(--pcb-selection-opacity)), var(--card))" : "var(--card)"
  return <g textRendering="geometricPrecision" className="[&_text]:pointer-events-none" style={{ "--header-surface": surface } as React.CSSProperties}>
    {!board.bare && <Plate rotation={rotation} mirror={mirror} layout={board} name={source.name} step={step} labelled={labels} selected={selected} select={select} />}
    {layout.daughter && <DaughterBoard mirror={mirror} mount={layout.daughter} step={step} px={px} rotation={rotation} />}
    {parts.filter(p => !layer(p)).map(device)}
    {layout.soon.map(area => <Area key={area.ref} model={source.id} area={area} px={step} rotation={rotation} mirror={mirror} />)}
    {parts.filter(layer).map(device)}
  </g>
})
