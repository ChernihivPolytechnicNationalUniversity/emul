export type Format = "number" | "hex" | "text"
const MOST = 6

/** What the owner of the phone typed, as the bytes that go over the air: a number has its lowest byte first. */
export function parseValue(text: string, format: Format): Uint8Array | null {
  if (format === "text") return text ? new TextEncoder().encode(text) : null
  const plain = text.trim()
  if (format === "hex") {
    const digits = plain.replace(/0x|[\s,:]/gi, "")
    return /^([0-9a-f]{2})+$/i.test(digits) ? Uint8Array.from(digits.match(/../g)!, (v) => parseInt(v, 16)) : null
  }
  if (!/^\d{1,15}$/.test(plain)) return null
  const out: number[] = []
  let v = Number(plain)
  do out.push(v % 256)
  while ((v = Math.floor(v / 256)))
  return Uint8Array.from(out)
}
export function valueText(value: Uint8Array, format: Format): string {
  if (!value.length) return "empty"
  if (format === "text") return new TextDecoder().decode(value)
  if (format === "number" && value.length <= MOST) return String(value.reduceRight((n, v) => n * 256 + v, 0))
  return Array.from(value, (v) => v.toString(16).padStart(2, "0")).join(" ")
}

type Scale = { bytes: number; signed?: boolean; decimals: number; unit: string; unknown?: number }
/** Bluetooth SIG, GATT Specification Supplement. */
const SCALES: Record<string, Scale> = {
  "2a19": { bytes: 1, decimals: 0, unit: "%" },
  "2a6d": { bytes: 4, decimals: 1, unit: "Pa" },
  "2a6e": { bytes: 2, signed: true, decimals: 2, unit: "°C", unknown: -0x8000 },
  "2a6f": { bytes: 2, decimals: 2, unit: "%", unknown: 0xffff },
}
export function measured(uuid: string, value: Uint8Array): string | null {
  const scale = SCALES[uuid]
  if (!scale || value.length !== scale.bytes) return null
  const raw = value.reduceRight((n, v) => n * 256 + v, 0)
  const top = 2 ** (8 * scale.bytes)
  const n = scale.signed && raw >= top / 2 ? raw - top : raw
  return n === scale.unknown ? "not known" : `${(n / 10 ** scale.decimals).toFixed(scale.decimals)} ${scale.unit}`
}
