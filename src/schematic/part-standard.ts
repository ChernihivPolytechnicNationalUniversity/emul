import { addressableLeds } from "./addressable-led"
import { displayPanels } from "./display-panel"
import { leadlessReach, type IcPackageSpec } from "./ic-package"
import type { MountedName } from "./mounted-part"
import { transducerSizes } from "./ultrasonic-transducer"

type CaseSize = readonly [width: number, height: number]
type CasedName = MountedName | "Trimmer" | "PushEncoder" | "Membrane" | "InstrumentCase" | "SealedProbe" | "AddressableLed" | "DisplayPanel" | "UltrasonicTransducer"

function sizesOf<Name extends string, Part>(catalogue: Record<Name,Part>, size: (part: Part) => CaseSize) {
  return Object.fromEntries(Object.entries<Part>(catalogue).map(([name,part]) => [name,size(part)])) as Record<Name,CaseSize>
}

const chip = {
  "0201": [.6,.3], "0402": [1,.5], "0603": [1.6,.8], "0805": [2,1.25], "1206": [3.1,1.6],
  "1210": [3.1,2.6], "1812": [4.5,3.2], "2010": [5,2.5], "2512": [6.35,3.1],
} as const satisfies Record<string,CaseSize>

const moulded = { A: [3.2,1.6], B: [3.5,2.8], C: [6,3.2], D: [7.3,4.3], E: [7.3,6] } as const satisfies Record<string,CaseSize>

export const caseSizes = {
  ChipResistor: chip,
  ChipCapacitor: chip,
  FerriteBead: chip,
  Varistor: chip,
  Fuse: chip,
  EsdSuppressor: chip,
  PolarisedCapacitor: { "0805": chip["0805"], ...moulded },
  TantalumCapacitor: moulded,
  ResistorArray: { "2 × 0402": [1,1], "2 × 0603": [1.6,1.6], "4 × 0402": [2,1], "4 × 0603": [3.2,1.6] },
  ElectrolyticCan: { "Ø 4": [4.3,4.3], "Ø 5": [5.3,5.3], "Ø 6.3": [6.6,6.6], "Ø 8": [8.3,8.3], "Ø 10": [10.3,10.3] },
  ChipDiode: { "SOD-523": [1.6,.8], "SOD-323": [2.5,1.25], "SOD-123": [3.7,1.6], MiniMELF: [3.5,1.5], SMA: [5.1,2.6], SMB: [5.3,3.6], SMC: [7.9,5.9] },
  Transistor: { "SOT-523": [1.6,1.6], "SOT-323": [2,2.1], "SOT-23": [2.9,2.4], "SOT-23-6": [2.9,2.8] },
  Accelerometer: { "LGA-14": [3,5] },
  Trimmer: { TC33X: [3,3.8], PVZ3A: [3.1,3.6] },
  PushEncoder: { EC11E: [11.7,12] },
  Membrane: { "27899": [69,76], MP013547: [95,100] },
  InstrumentCase: { "TOL-18627": [54.7,27.4] },
  SealedProbe: { "JSN-SR04T": [25,25] },
  AddressableLed: sizesOf(addressableLeds,({ body }) => [body,body]),
  DisplayPanel: sizesOf(displayPanels,({ width,height }) => [width,height]),
  UltrasonicTransducer: sizesOf(transducerSizes,diameter => [diameter,diameter]),
} as const satisfies Partial<Record<CasedName,Record<string,CaseSize>>>

const tolerance = .3

export function nearestCase(kind: CasedName, width: number, height: number) {
  const sizes: Record<string,CaseSize> | undefined = kind in caseSizes ? caseSizes[kind as keyof typeof caseSizes] : undefined
  if (!sizes) return
  const ranked = Object.entries(sizes).map(([name,[w,h]]) => ({ name, error: Math.max(Math.abs(width-w),Math.abs(height-h)) }))
    .sort((a,b) => a.error-b.error)
  return { ...ranked[0], standard: ranked[0].error <= tolerance+1e-9 }
}

const unmarked = new Set<string>(["ChipCapacitor","FerriteBead","Varistor"])
const threeDigit = /^\d{3}$/, fourDigit = /^\d{4}$/, radix = /^(?:R\d{1,3}|\d+[RKM]\d*)$/, e96 = /^\d{2}[A-FHRSXYZ]$/, jumperCode = /^0+$/, printedPoint = /^\d\.\d$/

export function resistorCode(text: string) {
  return [threeDigit,fourDigit,radix,e96,jumperCode,printedPoint].some(code => code.test(text))
}

export function markingFault(kind: string, width: number, height: number, print?: { first: string }) {
  if (!print) return
  if (unmarked.has(kind)) return kind + " leaves the factory without a marking"
  if (kind !== "ChipResistor" && kind !== "ResistorArray") return
  if (kind === "ChipResistor" && Math.max(width,height) < 1.3) return "0402 and smaller resistors carry no marking"
  if (!resistorCode(print.first)) return "Not an IEC 60062 resistance code: " + print.first
}

const finestPitch = .4

export function arrayFault(width: number, height: number, pins: number) {
  const size = nearestCase("ResistorArray",width,height)!
  if (Number(size.name[0])*2 !== pins) return size.name + " has " + Number(size.name[0])*2 + " terminals, not " + pins
}

export function leadFault({ layout, width, height, pins }: IcPackageSpec) {
  if (layout === "Two sides") {
    if (pins % 2 && pins !== 3 && pins !== 5) return "Odd pin counts exist only in three and five lead packages"
    if (Math.ceil(pins/2)*finestPitch > width+1e-9) return "Leads closer than 0.4 mm"
  }
  if (layout === "Four sides" || layout === "Leadless") {
    if (layout === "Leadless" ? pins < 6 || pins % 2 : pins < 8 || pins % 4) return "Rows of a four sided package must match"
    if (pins/4*finestPitch > Math.min(width,height)*(layout === "Leadless" ? leadlessReach : 1)+1e-9) return "Leads closer than 0.4 mm"
  }
}
