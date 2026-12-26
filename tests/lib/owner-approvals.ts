import { partPolicies } from "../../src/schematic/part-library"

type Status = typeof partPolicies.Pin.status

export const ownerApproved: readonly string[] = [
  "Accelerometer","AddressableLed","BicolourLed","BoardBracket","BoardLine","BoardLogo","BoardText","ChipCapacitor","ChipDiode","ChipResistor","Crystal",
  "DcConnector","DisplayPanel","ElectrolyticCan","EsdSuppressor","FerriteBead","FfcTail","Fuse","GasSensor","IcPackage","Inductor","InstrumentCase","Joystick","Jumper",
  "Membrane","MembraneKey","PCB","Pin","PinHeader","PolarisedCapacitor","PushButton","PushEncoder","ResistorArray","SealedProbe","SlideSwitch","SmdLed",
  "SolderBridge","Soon","TantalumCapacitor","Transformer","Transistor","Trimmer","UltrasonicTransducer","UsbConnector","Varistor","ZeroOhmLink","ZeroOhmSelector",
]

export const withoutApproval: Readonly<Record<string,Exclude<Status,"approved">>> = {
  TemporaryRibbon: "temporary", PrintedAntenna: "candidate", RadioModule: "candidate",
}

export function approvalFaults(policies: Readonly<Record<string,{ status: Status }>> = partPolicies): string[] {
  const listed = new Map<string,Status>([...ownerApproved.map(name => [name,"approved"] as const),...Object.entries(withoutApproval)])
  const faults = Object.entries(policies).flatMap(([name,{ status }]) => {
    if (listed.get(name) === status) return []
    if (status === "approved") return `${name} is marked approved, but the owner's approval is needed: keep it a candidate, show him its Storybook page, and add it to ownerApproved only after he agrees`
    return `${name} is ${status}: list it so in withoutApproval, ${listed.get(name) ? "it stands there as "+listed.get(name) : "it is on no list"}`
  })
  return [...faults,...[...listed.keys()].filter(name => !Object.hasOwn(policies,name)).map(name => `${name} is on the owner's list but not in part-library.ts`)]
}
