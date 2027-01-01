/** Names of the Bluetooth SIG for 16-bit identifiers (Assigned Numbers, 3.4 and 3.8). */
const SERVICES: Record<number, string> = { 0x1800: "Generic Access", 0x1801: "Generic Attribute", 0x1802: "Immediate Alert", 0x1803: "Link Loss", 0x1804: "Tx Power", 0x1805: "Current Time", 0x1808: "Glucose", 0x1809: "Health Thermometer", 0x180a: "Device Information", 0x180d: "Heart Rate", 0x180f: "Battery", 0x1810: "Blood Pressure", 0x1812: "Human Interface Device", 0x1814: "Running Speed and Cadence", 0x1815: "Automation IO", 0x1816: "Cycling Speed and Cadence", 0x1818: "Cycling Power", 0x1819: "Location and Navigation", 0x181a: "Environmental Sensing", 0x181b: "Body Composition", 0x181c: "User Data", 0x181d: "Weight Scale", 0x1827: "Mesh Provisioning", 0x1828: "Mesh Proxy" }
const CHARACTERISTICS: Record<number, string> = { 0x2a00: "Device Name", 0x2a01: "Appearance", 0x2a04: "Preferred Connection Parameters", 0x2a05: "Service Changed", 0x2a06: "Alert Level", 0x2a07: "Tx Power Level", 0x2a19: "Battery Level", 0x2a1c: "Temperature Measurement", 0x2a24: "Model Number", 0x2a25: "Serial Number", 0x2a26: "Firmware Revision", 0x2a27: "Hardware Revision", 0x2a28: "Software Revision", 0x2a29: "Manufacturer Name", 0x2a2b: "Current Time", 0x2a37: "Heart Rate Measurement", 0x2a38: "Body Sensor Location", 0x2a39: "Heart Rate Control Point", 0x2a4d: "Report", 0x2a50: "PnP ID", 0x2a56: "Digital", 0x2a58: "Analog", 0x2a5a: "Aggregate", 0x2a6d: "Pressure", 0x2a6e: "Temperature", 0x2a6f: "Humidity", 0x2aa6: "Central Address Resolution", 0x2b29: "Client Supported Features", 0x2b2a: "Database Hash", 0x2b3a: "Server Supported Features" }

const numbered = (uuid: string) => (/^[0-9a-f]{4}$/.test(uuid) ? parseInt(uuid, 16) : -1)
export const serviceName = (uuid: string): string | null => SERVICES[numbered(uuid)] ?? null
export const characteristicName = (uuid: string): string | null => CHARACTERISTICS[numbered(uuid)] ?? null
const BASE = "-0000-1000-8000-00805f9b34fb"
/** The way an identifier is written: four digits for the SIG's own, the whole of it for the rest. */
export function uuidText(bytes: Uint8Array): string {
  const hex = Array.from(bytes, (v) => v.toString(16).padStart(2, "0")).reverse().join("")
  if (hex.length !== 32) return hex
  const whole = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-")
  return whole.startsWith("0000") && whole.endsWith(BASE) ? whole.slice(4, 8) : whole
}

/** The name an advertisement carries, or its scan response does (Core Specification Supplement, Part A, 1.2). */
export function advertisedName(...pdus: (Uint8Array | null)[]): string | null {
  let short: string | null = null
  for (const pdu of pdus)
    if (pdu)
      for (let at = 8; at + 1 < pdu.length && pdu[at]; at += 1 + pdu[at]) {
        const text = new TextDecoder().decode(pdu.subarray(at + 2, at + 1 + pdu[at]))
        if (pdu[at + 1] === 9) return text
        if (pdu[at + 1] === 8) short ??= text
      }
  return short
}
export const addressText = (bytes: Uint8Array) => Array.from(bytes, (v) => v.toString(16).padStart(2, "0")).reverse().join(":")
