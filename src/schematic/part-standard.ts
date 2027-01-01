import { addressableLeds } from "./addressable-led.ts"
import { displayPanels } from "./display-panel.ts"
import { gasSensorSizes } from "./gas-sensor.ts"
import type { IcPackageSpec } from "./ic-package.ts"
import type { CrystalForm } from "./mounted-part.ts"
import { slideCases, slidePins } from "./slide-switch.ts"
import { transducerSizes } from "./ultrasonic-transducer.ts"

type Housing = { layout?: IcPackageSpec["layout"]; form?: CrystalForm }
export type PartCase = Housing & { width: number; height: number; pins: readonly number[]; pitch?: number }
type Row = readonly [width: number, height: number, pins?: number | readonly number[], pitch?: number]

function fromRow([width,height,pins = 2,pitch]: Row, housing: Housing): PartCase {
  return { width,height,pins: typeof pins === "number" ? [pins] : pins,pitch,...housing }
}

function sizesOf<Name extends string, Part>(catalogue: Record<Name,Part>, size: (part: Part) => Row, housing: Housing = {}) {
  const entries = Object.entries<Part>(catalogue).map(([name,part]) => [name,fromRow(size(part),housing)])
  return Object.fromEntries(entries) as Record<Name,PartCase>
}

function cases<Name extends string>(rows: Record<Name,Row>, housing?: Housing) {
  return sizesOf(rows,row => row,housing)
}

const tantalum = cases({ "3216": [3.2,1.6], "3528": [3.5,2.8], "6032": [6,3.2], "7343": [7.3,4.3], "7360": [7.3,6] })

export const caseSizes = {
  ChipResistor: cases({
    "0201": [.6,.3], "0402": [1,.5], "0603": [1.6,.8], "0805": [2,1.25], "1206": [3.1,1.6], "1210": [3.1,2.6], "2010": [5,2.5], "2512": [6.35,3.1],
  }),
  ChipCapacitor: cases({
    "0402": [1,.5], "0603": [1.6,.8], "0805": [2,1.25], "1206": [3.2,1.6], "1210": [3.2,2.5], "1812": [4.5,3.2], "2220": [5.7,5],
  }),
  FerriteBead: cases({ "0201": [.6,.3], "0402": [1,.5], "0603": [1.6,.8], "0805": [2,1.25], "1206": [3.2,1.6], "1806": [4.5,1.6] }),
  Varistor: cases({ "0402": [1,.5], "0603": [1.6,.8], "0805": [2,1.25], "1206": [3.2,1.6], "1210": [3.2,2.5] }),
  Fuse: cases({ "0805": [2,1.25], "1206": [3.2,1.6], "1812": [4.5,3.2] }),
  EsdSuppressor: cases({ "0402": [1.04,.51], "0603": [1.66,.84] }),
  PolarisedCapacitor: tantalum,
  TantalumCapacitor: tantalum,
  ElectrolyticCan: cases({
    "Ø 4": [4.3,4.3], "Ø 5": [5.3,5.3], "Ø 6.3": [6.6,6.6], "Ø 8": [8.3,8.3], "Ø 10": [10.3,10.3], "Ø 12.5": [13.5,13.5], "Ø 16": [17,17], "Ø 18": [19,19],
  }),
  ResistorArray: cases({ "2 × 0402": [1,1,4,.65], "2 × 0603": [1.6,1.6,4,.8], "4 × 0402": [2,1,8,.5], "4 × 0603": [3.2,1.6,8,.8] }),
  Inductor: cases({
    "0402": [1,.5], "0603": [1.6,.8], "0805": [2,1.25], "2016": [2,1.6], "2520": [2.5,2],
    "3 × 3": [3,3], "4 × 4": [4,4], "5 × 5": [5,5], "6 × 6": [6,6], "2525": [6.86,6.47], "8 × 8": [8,8], "10 × 10": [10,10],
  }),
  Transformer: cases({ HX1198NL: [12.7,9.65,16,1.27], "KMS-1102NL": [12.7,9.4,16,1.27] }),
  ChipDiode: cases({
    "SOD-523": [1.6,.8], "SOD-323": [2.5,1.25], "SOD-123": [3.7,1.6], "SOD-123F": [3.5,1.6], "1206": [3.2,1.5],
    MiniMELF: [3.5,1.5], MELF: [5,2.5], SMA: [5.1,2.6], SMB: [5.3,3.6], SMC: [7.9,5.9],
  }),
  Transistor: cases({
    "SC-75": [1.6,1.6,3,.5], "SOT-323": [2,2.1,3,.65], "SC-88": [2,2.1,6,.65], "SOT-23": [2.9,2.4,3,.95], "SOT-23-6": [2.9,2.8,6,.95],
  }),
  Accelerometer: cases({ "LGA-14": [3,5,14,.8] }),
  Crystal: {
    ...cases({ "HC-49/US": [10.9,4.65] },{ form: "Metal" }),
    ...cases({ "HC-49/US-SMD": [13,4.7] },{ form: "Metal with leads" }),
    ...cases({ "1610": [1.6,1], "2012": [2,1.2], "2016": [2,1.6], "3215": [3.2,1.5], "3225": [3.2,2.5], "5032": [5,3.2], "6035": [6,3.5], "8038": [8,3.8] },{ form: "SMD metal" }),
    ...cases({ "3213": [3.2,1.3,3,.95], "4520": [4.5,2,3,1.5] },{ form: "Ceramic" }),
    ...cases({ "2 × 6": [6,2], "3 × 8": [8,3] },{ form: "Cylindrical" }),
  },
  IcPackage: {
    ...cases({
      "SOT-23": [2.9,2.4,3,.95], "SOT-23-5": [2.9,2.8,5,.95], "SOT-23-6": [2.9,2.8,6,.95], "SC-70-5": [2,2.1,5,.65], "SC-88": [2,2.1,6,.65],
      "VSSOP-8": [3,4.9,8,.65], "TSSOP-8": [3,6.4,8,.65], "SOIC-8": [4.9,6,8,1.27], "TSSOP-14": [5,6.4,14,.65], "SOIC-14": [8.65,6,14,1.27],
      "SOIC-8 208 mil": [5.28,7.9,8,1.27],
      "TSSOP-16": [5,6.4,16,.65], "SSOP-16": [6.2,7.8,16,.65], "SOIC-16": [9.9,6,16,1.27], "SOIC-16W": [10.3,10.3,16,1.27],
      "TSSOP-20": [6.5,6.4,20,.65], "SSOP-28": [10.2,7.8,28,.65], "SOIC-28W": [17.9,10.3,28,1.27],
    },{ layout: "Two sides" }),
    ...cases({
      "TQFP-32": [9,9,32,.8], "LQFP-48": [9,9,48,.5], "LQFP-64": [12,12,64,.5], "LQFP-100": [16,16,100,.5],
      "LQFP-144": [22,22,144,.5], "LQFP-176": [26,26,176,.5], "LQFP-208": [30,30,208,.5],
    },{ layout: "Four sides" }),
    ...cases({
      "QFN-24": [4,4,24,.5], "QFN-28": [5,5,28,.5], "QFN-32": [5,5,32,.5], "QFN-40": [6,6,40,.5], "QFN-40 5 × 5": [5,5,40,.4], "UFQFPN-48": [7,7,48,.5], "QFN-60": [7,7,60,.4],
    },{ layout: "Leadless" }),
    ...cases({ "DFN-6": [3,3,6,.95], "WDFN-10": [2.5,2.5,10,.5], "WDFN-14": [4,3,14,.5], "XSON-8": [2,3,8] },{ layout: "Leadless two sides" }),
    ...cases({ "Flip-Chip-11": [1.44,1.94,11,.5] },{ layout: "Bumps" }),
    ...cases({ "Pico 2 W radio": [12.16,10.37,63] },{ layout: "Shield can" }),
    ...cases({ "DIP-28": [34.67,7.24,28,2.54] },{ layout: "DIP socket" }),
    ...cases({ "SOT-223": [6.5,7,3,2.3] },{ layout: "SOT-223" }),
    ...cases({ DPAK: [6.54,9.91,3,2.29] },{ layout: "DPAK" }),
  },
  PushButton: cases({
    "12 × 12": [12,12,[4,5]], "6 × 6": [6,6,[2,4,5]], "6 × 3.5": [6,3.5], "5.2 × 5.2": [5.2,5.2,4], "4.5 × 4.5": [4.5,4.5,4],
    "4.2 × 3.2": [4.2,3.2,4], "4.2 × 2.8": [4.2,2.8,[4,5]], "4 × 2.5": [4,2.5], "4.5 × 3.6": [4.5,3.6],
  }),
  SlideSwitch: sizesOf(slideCases,({ width,height,positions }) => [width,height,slidePins(positions)]),
  SmdLed: cases({ "0402": [.5,1], "0603": [.8,1.6], "0805": [1.25,2], "1206": [1.6,3.2], "PLCC-2": [2.8,3.5] }),
  BicolourLed: cases({ "0603": [.8,1.6,4], "0606": [1.5,1.6,4], "PLCC-4": [2.8,3.5,4] }),
  AddressableLed: sizesOf(addressableLeds,({ body }) => [body,body,4]),
  DisplayPanel: sizesOf(displayPanels,({ width,height }) => [width,height,[]]),
  UltrasonicTransducer: sizesOf(transducerSizes,diameter => [diameter,diameter]),
  GasSensor: { ...sizesOf({ "Ø 9.4": gasSensorSizes["Ø 9.4"] },d => [d,d,3]), ...sizesOf({ "Ø 16": gasSensorSizes["Ø 16"], "Ø 16.7": gasSensorSizes["Ø 16.7"], "Ø 19": gasSensorSizes["Ø 19"] },d => [d,d,6]) },
  Trimmer: cases({ TC33X: [3,3.8,3], PVZ3A: [3.1,3.6,3] }),
  PushEncoder: cases({ EC11E: [11.7,12,5] }),
  Membrane: cases({ "27899": [69,76,8], MP013547: [95,100,8] }),
  InstrumentCase: cases({ "TOL-18627": [54.7,27.4,[]] }),
  SealedProbe: cases({ "JSN-SR04T": [25,25,[]] }),
}

type CasedName = keyof typeof caseSizes
type Size = { width: number; height: number }
export type DrawnCase = Size & { pins?: number; layout?: string; form?: string }
type Match = { name: string; entry: PartCase; error: number }

export function casesOf(kind: string): Record<string,PartCase> {
  return Object.hasOwn(caseSizes,kind) ? caseSizes[kind as CasedName] : {}
}

const allowance = ({ width,height }: Size) => Math.min(.3,.05+.1*Math.max(width,height))+1e-9

function bySize(kind: string, { width,height }: Size): Match[] {
  return Object.entries(casesOf(kind)).map(([name,entry]) =>
    ({ name,entry,error: Math.max(Math.abs(width-entry.width),Math.abs(height-entry.height)) })).sort((a,b) => a.error-b.error)
}

const housedAs = ({ layout,form }: DrawnCase) => ({ entry }: Match) => entry.layout === layout && entry.form === form
const leadsAs = ({ pins }: DrawnCase) => ({ entry }: Match) => pins === undefined || entry.pins.includes(pins)

export function nearestCase(kind: string, width: number, height: number) {
  const [first] = bySize(kind,{ width,height })
  return first && { name: first.name,error: first.error,standard: first.error <= allowance({ width,height }) }
}

export function standardCase(kind: string, part: DrawnCase) {
  return bySize(kind,part).filter(housedAs(part)).filter(leadsAs(part)).find(({ error }) => error <= allowance(part))
}

const namesOf = (matches: Match[]) => matches.map(({ name }) => name).join(", ")

export function caseFault(kind: string, part: DrawnCase): { rule: "case" | "housing" | "leads"; detail: string } | undefined {
  const all = bySize(kind,part)
  if (!all.length) return
  const size = `${part.width} × ${part.height}`
  const close = all.filter(({ error }) => error <= allowance(part))
  if (!close.length) return { rule: "case",detail: `${kind} ${size}, nearest ${all[0].name}` }
  const housed = close.filter(housedAs(part))
  if (!housed.length) return { rule: "housing",detail: `${size} is ${namesOf(close)}, not ${part.layout ?? part.form}` }
  if (!housed.some(leadsAs(part))) return { rule: "leads",detail: `${namesOf(housed)} with ${part.pins} leads` }
}

const unmarked = new Set<string>(["ChipCapacitor","FerriteBead","Varistor"])
const digits = /^\d{3,4}$/, lettered = /^(?=.{3,5}$)\d*[LRKMG]\d*$/, e96 = /^(?:0[1-9]|[1-8]\d|9[0-6])[A-FHRSXYZ]$/, zeros = /^0+$/, printedPoint = /^\d\.\d$/

export function resistorCode(text: string) {
  return [digits,lettered,e96,zeros,printedPoint].some(code => code.test(text))
}

export function markingFault(kind: string, width: number, height: number, print?: { first: string }) {
  if (!print) return
  if (unmarked.has(kind)) return kind + " leaves the factory without a marking"
  if (kind !== "ChipResistor" && kind !== "ResistorArray") return
  if (kind === "ChipResistor" && Math.max(width,height) < 1.3) return "0402 and smaller resistors carry no marking"
  if (!resistorCode(print.first)) return "Not an IEC 60062 resistance code: " + print.first
}
