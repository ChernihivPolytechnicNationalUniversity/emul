import { memo, useCallback, useLayoutEffect, useMemo, useRef } from "react"
import * as mounted from "@/components/field/MountedParts"
import { AddressableLed } from "@/components/field/AddressableLed"
import { DcConnector } from "@/components/field/DcConnector"
import { EthernetConnector } from "@/components/field/EthernetConnector"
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
import { RadioModule } from "@/components/field/RadioModule"
import { PrintedAntenna } from "@/components/field/PrintedAntenna"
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
import { focusPlan, ledRoom } from "@/schematic/boards/focus"
import { placementLabel, populatedLayout, type BoardLayout, type Placement, type Reservation } from "@/schematic/boards/layout"
import { seenHeader } from "@/schematic/boards/headers"
import { centeredSocket } from "@/schematic/boards/ports"
import { MODULE_MM } from "@/schematic/boards/core-module"
import { mirrorLayout, mirrorReading, mirrorShapes, mirrorSource } from "@/schematic/boards/mirror"
import { boardMarks } from "@/schematic/boards/printing"
import { workingProfile } from "@/schematic/boards/profile"
import { reservationArt } from "@/schematic/boards/reservations"
import { contactLabelsShown, indicatorLabelShown, indicatorTier, nextScaleStep, partTier, scaleStep, textReadable, type Tier } from "@/schematic/detail"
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

type Turn = (next: Reading) => void

type CapsProps = {
  part: Extract<Placement,{ kind: "Jumper" }>
  tier: Tier
  rotation: HeaderRotation
  mirrored?: boolean
  reading: number
  turn?: Turn
}

function Caps({ part, tier, rotation, mirrored, reading, turn }: CapsProps) {
  const { pattern, angle, mirror, postLabels, postLabelSize } = part
  return <Jumper name={part.ref.split(":").at(-1)} {...{ pattern, angle, mirror, postLabels, postLabelSize, tier }} value={capsOf(reading)} viewRotation={rotation} viewMirror={mirrored}
    label={placementLabel(part,rotation,mirrored)}
    onChange={turn && (caps => turn(caps.reduce((mask,i) => mask | 1 << i-1,0)))} />
}

function Socket({ source, id, tier, value, rotation, turn, lamps }: { lamps?: LiveFeed; source: ComponentDef; id: string; tier: Tier; value: boolean; rotation: HeaderRotation; turn?: Turn }) {
  const flip = readable(rotation)
  const port = centeredSocket(source,id)
  if (port.type === "ethernet") return <g transform={`translate(${port.x*pitch} ${port.y*pitch})`}>
    <EthernetConnector connector={port.connector} side={port.side} tier={tier} value={value} name={port.label} lamps={lamps && { id, feed: lamps }} />
  </g>
  const props = { g: mm, tier, keyboard: true, value, name: port.label, onChange: turn && (() => turn(!value)) }
  return port.type === "usb" ? <UsbConnector {...props} part={port} textScale={1} partText={(x,y) => flip ? `rotate(${flip} ${x} ${y})` : undefined} /> : <DcConnector {...props} part={port} />
}

type BankProps = {
  mirror?: boolean
  source: ComponentDef
  rotation: HeaderRotation
  part: Extract<Placement,{ kind:"PinHeader" }>
  labels: boolean
  printed: readonly string[]
}

const HeaderBank = memo(function HeaderBank({ source, part: p, rotation, labels, printed, mirror }: BankProps) {
  const { header,placement } = seenHeader(source,p,rotation,mirror)
  if (header.table && printed.length) {
    const cells = { ...header.table.labels }
    for (const contact of header.rows.flat()) if (printed.includes(contact.id)) cells[contact.id] = null
    header.table = { ...header.table,labels:cells }
  } else if (printed.length) header.unnamed = printed
  return <g transform={`rotate(${-rotation})`}>
    <PinHeader centered viewRotation={rotation} viewMirror={mirror} header={header} grid={pitch} caption={p.showName === false ? "" : p.caption}
      placement={labels ? placement : "Printed"} contacts={false} />
  </g>
})

const grips = new Set<Placement["kind"]>(["PushButton","SlideSwitch","SolderBridge","ZeroOhmLink","ZeroOhmSelector","Trimmer","PushEncoder"])

function gripSize(p: Placement, px: number, spacing = 4) {
  if (!grips.has(p.kind)) return
  const { width,height } = p.kind === "PushButton" ? buttonPackages[p.package] : p.kind === "SlideSwitch" ? slideCases[p.package] : p.kind === "Trimmer" ? trimmerPackages[p.package] : p.kind === "PushEncoder" ? encoderSize(p.shaft) : p as { width: number; height: number }
  const size = Math.min(spacing,24/px)
  return size > Math.min(width,height) ? size : undefined
}

type DeviceProps = {
  source: ComponentDef
  part: Exclude<Placement,{ kind: "PinHeader" }>
  rotation: HeaderRotation
  tier: Tier
  hit?: number
  ribbonLabels?: boolean
  zero?: ZeroMark
  labelled: boolean
  pxPerMm?: number
  growth?: number
  resolveLeads?: boolean
  print?: CasePrint
  reading: Reading
  mirror?: boolean
  onTurn?: (part: Placement, next: Reading) => void
  lamps?: LiveFeed
}

const unpowered: Lamps = {
  subscribe(_, shine) {
    shine(0)
    return () => {}
  },
}

const Device = memo(function Device({ source, part: p, tier, rotation, hit, ribbonLabels = false, zero, labelled, growth, pxPerMm, resolveLeads, print, reading, mirror, onTurn, lamps }: DeviceProps) {
  const value = !!reading
  const turn = onTurn && ((next: Reading) => onTurn(p,next))
  const angle = p.angle ?? 0
  const name = p.ref.split(":").at(-1)!
  const label = placementLabel(p,rotation,mirror)
  switch (p.kind) {
    case "TemporaryRibbon":
      return <TemporaryRibbon pins={source.pins.filter(v => v.connector === name)}
        labels={ribbonLabels} rotation={rotation} mirror={mirror} contacts={false} />
    case "Pin": {
      const contact = source.pins.find(item => item.id === p.bind)!
      const side = p.labelSide?.toLowerCase() as "left" | "right" | undefined
      return <g transform={`rotate(${-rotation})`}>
        <Pin x={0} y={0} grid={pitch} kind={contact.kind} labelOnly
          label={labelled ? contact.label || p.bind : ""} labelAt={pinLabelPlacement(rotateSide(side ?? contact.labelAt ?? "right",rotation))} pinId={p.bind} />
      </g>
    }
    case "UsbConnector":
    case "DcConnector":
    case "EthernetConnector":
      return <Socket rotation={rotation} source={source} id={p.bind} tier={tier} value={value} turn={turn} lamps={lamps} />
    case "PushButton":
      return <PushButton name={p.bind} part={{ ...buttonPackages[p.package], capColor:p.capColor }} angle={angle} tier={tier}
        label={label} print={p.print && uprightButton(p.package,angle+rotation,p.print)} value={value} minHitSize={hit} onChange={turn} />
    case "Joystick":
      return <g transform={`rotate(${-rotation})`}>
        <Joystick angle={rotation} value={(mirror ? mirrorReading(reading) : reading) as JoystickDirection} tier={tier} arrows showLabels
          labels={mirror ? { left: joystickAxes.right.label,right: joystickAxes.left.label } : undefined} onChange={turn && (next => turn(mirror ? mirrorReading(next) : next))} />
      </g>
    case "Jumper":
      return <Caps part={p} tier={tier} rotation={rotation} mirrored={mirror} reading={Number(reading)} turn={turn} />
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
    case "RadioModule":
      return <RadioModule model={p.model} tier={tier} angle={angle} viewRotation={rotation} mirror={mirror} pxPerMm={pxPerMm} />
    case "PrintedAntenna":
      return <PrintedAntenna trace={p.trace} tier={tier} angle={angle} mirror={mirror} />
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

const Area = memo(function Area({ model, area, px, rotation, mirror, full }: { full?: boolean; model: string; area: Reservation; px: number; rotation: HeaderRotation; mirror?: boolean }) {
  const scale = Math.max(1,area.width/60,area.height/60)
  const art = reservationArt(model,area.ref)
  return <g data-reserved={area.ref} transform={`translate(${area.x} ${area.y}) rotate(${-rotation}) scale(${scale})`} pointerEvents="none">
    <Soon {...art} shapes={mirror ? mirrorShapes(art.shapes) : art.shapes} assembly full={full} name={area.name} label={area.label ?? ""}
      width={area.width/scale} height={area.height/scale} angle={((area.angle ?? 0)+rotation)%360} pxPerMm={px*scale} />
  </g>
})

function layer(p: Placement) {
  if (p.kind === "PinHeader" || p.kind === "TemporaryRibbon" || p.kind === "Pin") return 2
  if ("bind" in p || isFixedLink(p) || p.kind === "Joystick" || p.kind === "Jumper") return 3
  return 0
}

type PlateProps = { full?: boolean; rotation: HeaderRotation; mirror?: boolean; layout: BoardLayout; name: string; step: number; labelled: boolean }

const Plate = memo(function Plate({ full, rotation, layout, name, step, labelled, mirror }: PlateProps) {
  const profile = useMemo(() => workingProfile(layout),[layout])
  const printing = useMemo(() => boardMarks(layout.print),[layout])
  return <g transform={`scale(${1/step})`}>
    <PCB full={full} turn={rotation} mirror={mirror} profile={profile} printing={printing} contactLabels={labelled} name={name} pxPerMm={step} />
  </g>
})

type FaceProps = {
  rotation: HeaderRotation
  mirror?: boolean
  full?: boolean
  focus: boolean
  layout: BoardLayout
  source: ComponentDef
  px: number
  early?: boolean
  namesDrawn?: boolean
  namesReachable?: boolean
  states: PartStates
  change?: (id: string, state: PartState, move?: object) => void
  mayTurn?: (patches: readonly Patch[]) => boolean
  lamps?: LiveFeed
}

export const BoardFace = memo(function BoardFace({ layout: board, source: definition, mirror, px, early, namesDrawn, namesReachable, rotation, full, focus, states, change, mayTurn, lamps }: FaceProps) {
  const now = useRef(states)
  useLayoutEffect(() => { now.current = states },[states])
  const turn = useCallback((p: Placement, next: Reading) => {
    const patches = turnControl(p,definition,now.current,next)
    if (mayTurn && !mayTurn(patches)) return
    const move = patches.length > 1 ? {} : undefined
    for (const [id,state] of patches) change?.(id,state,move)
  },[definition,change,mayTurn])
  const layout = useMemo(() => {
    const fitted = populatedLayout(board,definition.id)
    return mirror ? mirrorLayout(fitted,MODULE_MM.w) : fitted
  },[board,definition.id,mirror])
  const source = useMemo(() => mirror ? mirrorSource(definition) : definition,[definition,mirror])
  const spacing = useMemo(() => linkSpacing(layout),[layout])
  const room = useMemo(() => ledRoom(layout),[layout])
  const parts = useMemo(() => layout.parts.toSorted((a,b) => layer(a)-layer(b)),[layout])
  const plan = useMemo(() => focus ? focusPlan(layout,source,px) : undefined,[layout,source,px,focus])
  const printed = useMemo(() => boardMarks(layout.print).flatMap(mark => mark.role === "contact" ? mark.pins : []),[layout])
  const cell = cellPixels(px)
  const step = scaleStep(px)
  const labels = full || contactLabelsShown(cell)
  const caps = useMemo(() => focus ? focusPlan(layout,source,step) : undefined,[layout,source,step,focus])
  const mounts = useMemo(() => focus && early ? focusPlan(layout,source,nextScaleStep(step)) : plan,[layout,source,step,focus,early,plan])
  const overrides = layout.modelPrint?.[source.id]
  const marked = useMemo(() => new Map(parts.map(p => [p.ref,markOf(p,rotation,overrides?.[p.ref])])),[parts,rotation,overrides])
  const canLettering = useMemo(() => Math.min(...parts.flatMap(p =>
    p.kind === "ElectrolyticCan" ? [marked.get(p.ref)?.size(false) ?? Infinity] : [])),[parts,marked])
  const legible = (p: Placement, right: boolean, tier: Tier) => {
    const mark = marked.get(p.ref)
    if (!mark || tier !== "full") return
    const size = p.kind === "ElectrolyticCan" ? canLettering : mark.size(right)
    return full || textReadable(size*step) ? { print: mark.print,zero: mark.zero } : undefined
  }
  const drawn = useMemo(() => new Map(parts.map(p => [p.ref,{
    tier: full ? "full" as const : naturalTier(p,step),
    hit: gripSize(p,step,spacing.get(p)),
    ribbonLabels: p.kind === "TemporaryRibbon" ? full || fieldDetail(pitch,step,1).labels : undefined,
    resolveLeads: p.kind === "Transformer" ? full || transformerLeads(p.width,p.height!,cellPixels(step)) : undefined,
  }])),[parts,step,spacing,full])
  const bank = (p: Extract<Placement,{ kind:"PinHeader" }>, named: boolean) =>
    <HeaderBank part={p} source={source} rotation={rotation} labels={named} mirror={mirror} printed={printed} />
  const device = (p: Placement) => {
    const opacity = plan?.get(p.ref)?.opacity ?? 1
    const led = p.kind === "SmdLed"
    const indicator = led || p.kind === "AddressableLed"
    const live = indicator || p.kind === "DisplayPanel" || p.kind === "EthernetConnector"
    const { tier: natural,...marks } = drawn.get(p.ref)!
    const tier = indicator && !full ? indicatorTier(cell) : focusedTier(natural,caps?.get(p.ref))
    const reading = readControl(p,source,states)
    return <g key={p.ref} data-ref={p.ref} data-part={p.kind} opacity={opacity} transform={`translate(${p.x} ${p.y})`}>
      {p.kind === "PinHeader" ?
        early ? <>
          {!labels && bank(p,false)}
          {(labels || namesDrawn) && <g key="named" aria-hidden={!labels || undefined} opacity={labels ? undefined : 0} className={labels && namesReachable ? undefined : "[interactivity:inert]"}>{bank(p,true)}</g>}
        </> : bank(p,labels) :
        (mounts?.get(p.ref)?.opacity ?? 1) > 0 && <Device part={p} pxPerMm={p.kind === "RadioModule" ? step : undefined} source={source} rotation={rotation} {...marks} {...legible(p,!!reading,tier)} tier={tier}
          labelled={led ? full || indicatorLabelShown(cell) : p.kind === "Pin" && labels}
          growth={p.kind === "SmdLed" && focus ? beaconLength(p.length,px,room.get(p.ref)!)/p.length : undefined}
          reading={reading} mirror={mirror} onTurn={change ? turn : undefined} lamps={live ? lamps : undefined} />}
    </g>
  }
  return <g textRendering="geometricPrecision" className="[&_text]:pointer-events-none" style={{ "--header-surface": "var(--card)" } as React.CSSProperties}>
    {!board.bare && <Plate full={full} rotation={rotation} mirror={mirror} layout={board} name={source.name} step={step} labelled={labels} />}
    {layout.daughter && <DaughterBoard full={full} mirror={mirror} mount={layout.daughter} step={step} px={px} rotation={rotation} />}
    {parts.filter(p => !layer(p)).map(device)}
    {layout.soon.map(area => <Area full={full} key={area.ref} model={source.id} area={area} px={step} rotation={rotation} mirror={mirror} />)}
    {parts.filter(layer).map(device)}
  </g>
})
