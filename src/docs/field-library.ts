export const sharedParts = {
  Boards: ["PCB"],
  Contacts: ["Pin", "PinHeader"],
  Connectors: ["DcConnector", "UsbConnector"],
  Indicators: ["SmdLed"],
} as const

export const assemblyNames = ["ModuleAssembly", "BoardAssembly"] as const
export type AssemblyName = typeof assemblyNames[number]

export const fieldGroups = {
  ...sharedParts,
  Symbols: ["IcSymbol"],
  Assemblies: [] as AssemblyName[],
} as const
