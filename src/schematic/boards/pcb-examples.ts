import { cut, pcb, roundedBox, type OpeningKind, type PcbOpening } from "@/schematic/pcb"

const uno = { w: 68.58, h: 53.34 }
const netduino = { w: 68.58, h: 53.34 }
const nucleo64 = { w: 70, h: 82.5 }

const mounts = (points: [number, number][], size = 3.2) => points.map(([x, y]) => cut("Mount", x, y, size))
const rounded = ({ w, h, corner = 0 }: { w: number; h: number; corner?: number }, holes: PcbOpening[] = []) =>
  ({ ...pcb(w, h, holes, roundedBox(w, h, corner)), corner })

function shieldOutline(width: number, height: number, ethernet: boolean, hole = 17.78) {
  const x = width - 2.54
  const step = `H${x-1.524}L${x} 1.524V${hole-4.826}L${width} ${hole-2.286}V${height-5.08}L${x} ${height-2.54}`
  if (!ethernet) return `M1 0${step}V${height-1}A1 1 0 0 1 ${x-1} ${height}H1A1 1 0 0 1 0 ${height-1}V1A1 1 0 0 1 1 0Z`
  const dy = (height-netduino.h)/2
  return `M0 0${step}V${height}H0V${16.992854+dy}H8.619998A1 1 0 0 0 9.619996 ${15.992856+dy}V${11.69289+dy}A1 1 0 0 0 8.619998 ${10.692892+dy}H0Z`
}

function tabbedOutline(width: number, height: number) {
  const corner = 2, depth = 2.01
  const shoulder = height-depth, widened = (width-nucleo64.w)/2
  const [from,fromFoot,toFoot,to] = [11.34,13.48,46.47,48.45].map(x => x+widened)
  const arc = `a${corner} ${corner} 0 0 1`
  return `M${corner} 0H${width-corner}${arc} ${corner} ${corner}V${shoulder-corner}${arc} ${-corner} ${corner}H${to}L${toFoot} ${height}H${fromFoot}L${from} ${shoulder}H${corner}${arc} ${-corner} ${-corner}V${corner}${arc} ${corner} ${-corner}Z`
}

export const boardProfiles = {
  "Open746I-C": rounded({ w: 185, h: 135, corner: 12.7 }, mounts([
    [14.1, 8.4], [171.1, 8.3], [14.3, 123.2], [171, 123.2],
    [110.9, 8.35], [159.2, 8.35], [110.9, 97.2], [159.2, 97.2],
  ])),
  "Arduino Uno": pcb(uno.w, uno.h, mounts([[66.04, 17.78], [66.04, 45.72], [15.24, 2.54], [13.97, 50.8]]),
    shieldOutline(uno.w,uno.h,false)),
  "Arduino Nano": rounded({ w: 17.78, h: 43.18, corner: 0 }, mounts([[1.27, 1.27], [16.51, 1.27], [1.27, 41.91], [16.51, 41.91]], 1.651)),
  "Nucleo-F429ZI": rounded({ w: 70, h: 133.32, corner: 2 }, [
    ...mounts([[11, 27.4], [59.1, 29], [44, 79.6], [11.9, 103.9], [57.9, 103.8]]),
    cut("Edge slot", 7.225, 25, 1.02, { length: 16.49 }),
    cut("Slot", 28.47, 25, 1.02, { length: 19 }),
    cut("Edge slot", 62.51, 25, 1.02, { length: 17.02 }),
    cut("Slot", 46.17, 25, 1.02, { length: 8.5 }),
  ]),
  "Nucleo-L476RG": pcb(nucleo64.w, nucleo64.h, [
    ...mounts([[10.87, 27.93], [59.13, 29.2], [43.89, 80]]),
    cut("Edge slot", 7.485, 25.02, 1.02, { length: 17.01 }),
    cut("Slot", 28.49, 25.02, 1.02, { length: 20.02 }),
    cut("Edge slot", 62.25, 25.02, 1.02, { length: 17.54 }),
    cut("Slot", 46.285, 25.02, 1.02, { length: 8.29 }),
  ], tabbedOutline(nucleo64.w, nucleo64.h)),
  "Netduino Plus 2": pcb(netduino.w, netduino.h, mounts([[15.24, 2.54], [66.04, 17.78], [66.04, 45.72]]),
    shieldOutline(netduino.w,netduino.h,true)),
  "STM32F4 Discovery": rounded({ w: 66, h: 97, corner: .6 }),
  "Black Pill": rounded({ w: 52.81, h: 20.78, corner: .43 }),
  "STM32-H405": rounded({ w: 60.96, h: 34.29 }),
  "STM32-E407": rounded({ w: 101.6, h: 85.598 }, mounts([[3.302, 3.302], [98.298, 3.302], [3.302, 82.296], [98.298, 82.296]], 3.302)),
}

export function boardOutline(name: keyof typeof boardProfiles, width: number, height: number, hole?: number) {
  const profile = boardProfiles[name]
  if ("corner" in profile) return roundedBox(width,height,profile.corner)
  return name === "Nucleo-L476RG" ? tabbedOutline(width,height) : shieldOutline(width,height,name === "Netduino Plus 2",hole)
}

export const sampleShapes = ["Rectangle", "Rounded", "Chamfer", "Disc", "Ring", "Capsule", "L board", "Fork", "Shield", "Castellated", "Freeform"] as const

export type Outline = {
  shape: typeof sampleShapes[number]
  width: number
  height: number
  radius: number
  shieldStep?: number
}

export const initialBoard: Required<Outline> & { diameter: number } = { shape: "Rounded", width: 64, height: 42, diameter: 42, radius: 3, shieldStep: 17.78 }

export const shieldRoom = { top: 6.35, bottom: 2.794, side: 4.064 }

type Sample = Outline & {
  kind: OpeningKind
  size: number
  angle: number
  dx: number
  dy: number
}

export const sample: Sample = {
  shape: "Rounded", kind: "Slot", width: 64, height: 42, radius: 4, size: 3.2, angle: -30, dx: 0, dy: 0,
}

export function isCircular(shape: Outline["shape"]) {
  return shape === "Disc" || shape === "Ring"
}

function steppedShield({ width, height, shieldStep }: Outline) {
  const lowest = height - shieldRoom.bottom
  if (shieldStep === undefined || width <= shieldRoom.side || lowest < shieldRoom.top) return
  return shieldOutline(width, height, false, Math.min(lowest, Math.max(shieldRoom.top, shieldStep)))
}

export function shapeBoard(outline: Outline, openings: readonly PcbOpening[]) {
  const { shape, width, height: h, radius } = outline
  const round = isCircular(shape)
  const w = round ? h : width
  const c = Math.min(w, h) * .2
  const step = Math.min(1, w / 10, h / 20)
  const outlines: Partial<Record<Outline["shape"], string>> = {
    Chamfer: `M0 ${c}L${c} 0H${w-c}L${w} ${c}V${h}H0Z`,
    "L board": `M0 0H${w*.56}V${h*.42}H${w}V${h}H0Z`,
    Fork: `M0 0H${w}V${h}H${w*.72}V${h*.65}a${w*.22} ${h*.15} 0 0 0 ${-w*.44} 0V${h}H0Z`,
    Shield: steppedShield(outline) ?? `M0 0H${w-5*step}l${3*step} ${3*step}v${5*step}l${2*step} ${2*step}V${h-5*step}l${-2*step} ${2*step}v${3*step}H0Z`,
    Freeform: `M0 ${h*.48}C0 ${-h*.09} ${w*.32} 0 ${w*.53} ${h*.13}S${w} ${-h*.11} ${w} ${h*.42}Q${w} ${h} ${w*.6} ${h}Q0 ${h} 0 ${h*.48}Z`,
  }
  const r = round || shape === "Capsule" ? Math.min(w, h) / 2 : shape === "Rounded" ? radius : 0
  const holes = [...openings]
  if (shape === "Ring") holes.push(cut("Unplated bore", w / 2, h / 2, h * .55))
  if (shape === "Castellated") {
    for (const side of [0, w]) for (let i = 1; i < 9; i++) holes.push(cut("Castellation", side, h * i / 9, 1.8))
  }
  return pcb(w, h, holes, outlines[shape] ?? roundedBox(w, h, r))
}

export function sampleBoard({ kind, size, angle, dx, dy, ...outline }: Sample) {
  const { shape, width, height } = outline
  const w = isCircular(shape) ? height : width
  const x = shape === "L board" ? w * .28 : w / 2
  const y = shape === "Ring" ? height * .115 : shape === "Fork" ? height * .25 : height / 2
  const edge = kind === "Castellation" || kind === "Edge slot"
  return shapeBoard(outline, [cut(kind, (edge ? 0 : x) + dx, y + dy, size, { angle })])
}
