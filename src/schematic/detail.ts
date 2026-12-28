import { GRID } from "./grid"
import { MM_PER_CELL } from "./usb-connectors"

export const tiers = ["silhouette", "simple", "full"] as const
export type Tier = typeof tiers[number]
export type DetailRule = { simple: number; full: number }

const chip = { simple: 6, full: 14 }
const moulded = { simple: 4, full: 10 }
const leaded = { simple: 5, full: 10 }
const socket = { simple: 5, full: 12 }
const indicator = { simple: 3, full: 5 }

export const cellRules = {
  PrintedAntenna: chip,
  RadioModule: leaded,
  PushButton: moulded,
  Joystick: socket,
  SlideSwitch: leaded,
  Jumper: { simple: 5, full: 13 },
  SolderBridge: leaded,
  ZeroOhmLink: leaded,
  ZeroOhmSelector: chip,
  SmdLed: indicator,
  BicolourLed: indicator,
  AddressableLed: indicator,
  DisplayPanel: moulded,
  UltrasonicTransducer: socket,
  GasSensor: socket,
  UsbConnector: socket,
  DcConnector: socket,
  EthernetConnector: socket,
  Soon: socket,
  ChipResistor: chip,
  ChipCapacitor: chip,
  FerriteBead: chip,
  EsdSuppressor: chip,
  Varistor: chip,
  PolarisedCapacitor: moulded,
  TantalumCapacitor: moulded,
  ElectrolyticCan: moulded,
  Inductor: moulded,
  Fuse: moulded,
  ChipDiode: moulded,
  Crystal: moulded,
  ResistorArray: leaded,
  Transformer: leaded,
  Accelerometer: leaded,
  Transistor: leaded,
  Trimmer: chip,
  PushEncoder: socket,
  MembraneKey: { simple: 3, full: 8 },
  Membrane: { simple: 2, full: 6 },
  InstrumentCase: { simple: 2, full: 10 },
  SealedProbe: { simple: 2, full: 8 },
  FfcTail: { simple: 4, full: 11 },
} satisfies Record<string, DetailRule>

export type CellDetailed = keyof typeof cellRules

export const openingRule: DetailRule = { simple: 2, full: 7 }
export const logoRule: DetailRule = { simple: 12, full: 32 }
const packageRule = { bodyPx: 5, leadPitchPx: 2 }

const READABLE_TEXT_PX = 7
const CONTACT_LABEL_CELL_PX = 6
const INDICATOR_LABEL_CELL_PX = 8

const reaches = (px: number, limit: number) => px * (1 + Number.EPSILON * 8) >= limit

export function tierAt(rule: DetailRule, px: number): Tier {
  return reaches(px, rule.full) ? "full" : reaches(px, rule.simple) ? "simple" : "silhouette"
}

export function partTier(kind: CellDetailed, cellPx: number): Tier {
  return tierAt(cellRules[kind], cellPx)
}

export const indicatorTier = (cellPx: number) => tierAt(indicator, cellPx)

export function leadedTier(bodyPx: number, leadPitchPx: number): Tier {
  if (reaches(leadPitchPx, packageRule.leadPitchPx)) return "full"
  return reaches(bodyPx, packageRule.bodyPx) ? "simple" : "silhouette"
}

export function coarser(a: Tier, b: Tier | undefined): Tier {
  return b && tiers.indexOf(b) < tiers.indexOf(a) ? b : a
}

export const textReadable = (fontPx: number) => reaches(fontPx, READABLE_TEXT_PX)
export const contactLabelsShown = (cellPx: number) => reaches(cellPx, CONTACT_LABEL_CELL_PX)
export const contactLabelsNear = (cellPx: number) => reaches(cellPx, CONTACT_LABEL_CELL_PX / 2)
export const indicatorLabelShown = (cellPx: number) => reaches(cellPx, INDICATOR_LABEL_CELL_PX)

const STEPS_PER_OCTAVE = 4
const ACTUAL_SIZE = GRID / MM_PER_CELL

export const nextScaleStep = (step: number) => step * 2 ** (1 / STEPS_PER_OCTAVE)

export function scaleStep(pxPerMm: number) {
  return ACTUAL_SIZE * 2 ** (Math.floor(Math.log2(pxPerMm / ACTUAL_SIZE) * STEPS_PER_OCTAVE + 1e-9) / STEPS_PER_OCTAVE)
}
