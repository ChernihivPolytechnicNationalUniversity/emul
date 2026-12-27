export const sharedParts = {
  Boards: ["PCB", "BoardBracket", "BoardLine", "BoardLogo", "BoardText", "PrintedAntenna", "Soon"],
  Contacts: ["Jumper", "Pin", "PinHeader", "SolderBridge", "ZeroOhmLink", "ZeroOhmSelector"],
  Connectors: ["DcConnector", "EthernetConnector", "FfcTail", "TemporaryRibbon", "UsbConnector"],
  Controls: ["Joystick", "MembraneKey", "PushButton", "PushEncoder", "SlideSwitch", "Trimmer"],
  Displays: ["DisplayPanel"],
  Indicators: ["AddressableLed", "BicolourLed", "SmdLed"],
  Mechanical: ["InstrumentCase", "Membrane"],
  Packages: ["IcPackage", "RadioModule"],
  Passives: ["ChipCapacitor", "ChipResistor", "ElectrolyticCan", "FerriteBead", "Inductor", "PolarisedCapacitor", "ResistorArray", "TantalumCapacitor", "Transformer"],
  Protection: ["EsdSuppressor", "Fuse", "Varistor"],
  Semiconductors: ["ChipDiode", "Transistor"],
  Sensors: ["Accelerometer", "GasSensor", "SealedProbe", "UltrasonicTransducer"],
  Timing: ["Crystal"],
} as const

type PartName = typeof sharedParts[keyof typeof sharedParts][number]
type PartPolicy = {
  status: "approved" | "candidate" | "temporary"
  requires?: readonly PartName[]
  only?: { board: string; ref: string }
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
  EthernetConnector: { status: "approved" },
  TemporaryRibbon: { status: "temporary", only: { board: "open746i-c",ref: "base:P15" }, requires: ["Pin"] },
  UsbConnector: { status: "approved" },
  Joystick: { status: "approved" },
  PushButton: { status: "approved" },
  SolderBridge: { status: "approved" },
  ZeroOhmLink: { status: "approved" },
  ZeroOhmSelector: { status: "approved" },
  SlideSwitch: { status: "approved" },
  IcPackage: { status: "approved" },
  PrintedAntenna: { status: "approved" },
  RadioModule: { status: "approved", requires: ["PrintedAntenna"] },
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
  GasSensor: { status: "approved" },
  Crystal: { status: "approved" },
  BicolourLed: { status: "approved" },
  AddressableLed: { status: "approved" },
  DisplayPanel: { status: "approved" },
  UltrasonicTransducer: { status: "approved" },
  FfcTail: { status: "approved" },
  InstrumentCase: { status: "approved" },
  Membrane: { status: "approved" },
  MembraneKey: { status: "approved" },
  PushEncoder: { status: "approved" },
  SealedProbe: { status: "approved" },
  Trimmer: { status: "approved" },
  SmdLed: { status: "approved" },
}

export function partPolicy(name: string): PartPolicy | undefined {
  return Object.hasOwn(partPolicies, name) ? partPolicies[name as PartName] : undefined
}

export const assemblyNames = ["ModuleAssembly", "BoardAssembly"] as const
type AssemblyName = typeof assemblyNames[number]

export const fieldGroups = {
  ...sharedParts,
  Symbols: ["IcSymbol"],
  Assemblies: ["ModuleAssembly", "BoardAssembly"] as AssemblyName[],
} as const
