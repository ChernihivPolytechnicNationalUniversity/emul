export const sharedParts = {
  Boards: ["PCB", "BoardBracket", "BoardLine", "BoardLogo", "BoardText", "Soon"],
  Contacts: ["Jumper", "Pin", "PinHeader", "SolderBridge", "ZeroOhmLink", "ZeroOhmSelector"],
  Connectors: ["DcConnector", "FfcTail", "TemporaryRibbon", "UsbConnector"],
  Controls: ["Joystick", "MembraneKey", "PushButton", "PushEncoder", "SlideSwitch", "Trimmer"],
  Displays: ["DisplayPanel"],
  Indicators: ["AddressableLed", "BicolourLed", "SmdLed"],
  Mechanical: ["InstrumentCase", "Membrane"],
  Packages: ["IcPackage"],
  Passives: ["ChipCapacitor", "ChipResistor", "ElectrolyticCan", "FerriteBead", "Inductor", "PolarisedCapacitor", "ResistorArray", "TantalumCapacitor", "Transformer"],
  Protection: ["EsdSuppressor", "Fuse", "Varistor"],
  Semiconductors: ["ChipDiode", "Transistor"],
  Sensors: ["Accelerometer", "SealedProbe", "UltrasonicTransducer"],
  Timing: ["Crystal"],
} as const

type PartName = typeof sharedParts[keyof typeof sharedParts][number]
type PartPolicy = {
  status: "approved" | "candidate" | "temporary"
  requires?: readonly PartName[]
  only?: string
}

export const partPolicies: Record<PartName, PartPolicy> = {
  PCB: { status: "approved" },
  BoardBracket: { status: "approved" },
  BoardLine: { status: "approved" },
  BoardLogo: { status: "approved" },
  BoardText: { status: "approved" },
  Soon: { status: "approved" },
  Jumper: { status: "approved", requires: ["Pin"] },
  Pin: { status: "approved" },
  PinHeader: { status: "approved", requires: ["Pin"] },
  DcConnector: { status: "approved" },
  TemporaryRibbon: { status: "temporary", only: "base:P15", requires: ["Pin"] },
  UsbConnector: { status: "approved" },
  Joystick: { status: "approved" },
  PushButton: { status: "approved" },
  SolderBridge: { status: "approved" },
  ZeroOhmLink: { status: "approved" },
  ZeroOhmSelector: { status: "approved" },
  SlideSwitch: { status: "approved" },
  IcPackage: { status: "approved" },
  ChipCapacitor: { status: "approved" },
  ChipResistor: { status: "approved" },
  ElectrolyticCan: { status: "approved" },
  FerriteBead: { status: "approved" },
  Inductor: { status: "approved" },
  PolarisedCapacitor: { status: "approved" },
  ResistorArray: { status: "approved" },
  TantalumCapacitor: { status: "approved" },
  Transformer: { status: "approved" },
  EsdSuppressor: { status: "approved" },
  Fuse: { status: "approved" },
  Varistor: { status: "approved" },
  ChipDiode: { status: "approved" },
  Transistor: { status: "approved" },
  Accelerometer: { status: "approved" },
  Crystal: { status: "approved" },
  BicolourLed: { status: "approved" },
  AddressableLed: { status: "candidate" },
  DisplayPanel: { status: "candidate" },
  UltrasonicTransducer: { status: "candidate" },
  FfcTail: { status: "candidate" },
  InstrumentCase: { status: "candidate" },
  Membrane: { status: "candidate" },
  MembraneKey: { status: "candidate" },
  PushEncoder: { status: "candidate" },
  SealedProbe: { status: "candidate" },
  Trimmer: { status: "candidate" },
  SmdLed: { status: "approved" },
}

export function partPolicy(name: string): PartPolicy | undefined {
  return Object.hasOwn(partPolicies, name) ? partPolicies[name as PartName] : undefined
}

export const assemblyNames = ["ModuleAssembly", "BoardAssembly"] as const
export type AssemblyName = typeof assemblyNames[number]

export const fieldGroups = {
  ...sharedParts,
  Symbols: ["IcSymbol"],
  Assemblies: ["ModuleAssembly", "BoardAssembly"] as AssemblyName[],
} as const
