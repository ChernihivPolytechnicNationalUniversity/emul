/** Screen widths on offer, in seconds: from a few SPI clocks to a whole second. */
export const LOGIC_SPANS = [20e-6, 50e-6, 100e-6, 200e-6, 500e-6, 1e-3, 2e-3, 5e-3, 10e-3, 20e-3, 50e-3, 0.1, 0.2, 0.5, 1] as const

export type Protocol = "none" | "uart" | "spi" | "i2c" | "onewire"

/** Decoder settings: which channel plays which bus signal (channel ids), and the bus options. */
export type DecoderConfig = {
  protocol: Protocol
  /** Signal role → channel id. */
  roles: Record<string, string>
  baud: number
  /** UART frame, terminal style ("8N1", "7E1", …), and whether the line idles low. */
  frame: string
  invert: boolean
  cpol: 0 | 1
  cpha: 0 | 1
  /** SPI word: bits per word, bit order, chip-select polarity. */
  spiBits: number
  lsbFirst: boolean
  csActiveHigh: boolean
}

export const DEFAULT_DECODER: DecoderConfig = { protocol: "none", roles: {}, baud: 115200, frame: "8N1", invert: false, cpol: 0, cpha: 0, spiBits: 8, lsbFirst: false, csActiveHigh: false }

/** Names a channel's label may carry for each signal role, as boards and parts print them. */
export const ROLE_NAMES: Record<string, string[]> = {
  rx: ["RX", "RXD", "UART"],
  tx: ["TX", "TXD"],
  sck: ["SCK", "SCLK", "CLK"],
  mosi: ["MOSI", "SDI", "DIN", "COPI"],
  miso: ["MISO", "SDO", "DOUT", "CIPO"],
  cs: ["CS", "NSS", "SS", "CE", "CSN"],
  sda: ["SDA"],
  scl: ["SCL"],
  dq: ["DQ", "1W", "ONEWIRE", "OW"],
}

/**
 * Channels for a decoder's roles, as PulseView assigns them: a channel whose label names the role
 * ("U2.SCL", "PA5 SCK") takes it; the roles left take the channels left, in probe order.
 */
export function assignRoles(roles: readonly string[], channels: readonly { id: string; label: string }[]): Record<string, string> {
  const words = (label: string) => new Set(label.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean))
  const out: Record<string, string> = {}
  const used = new Set<string>()
  for (const role of roles) {
    const names = ROLE_NAMES[role] ?? []
    const hit = channels.find((c) => !used.has(c.id) && names.some((n) => words(c.label).has(n)))
    if (hit) {
      out[role] = hit.id
      used.add(hit.id)
    }
  }
  const rest = channels.filter((c) => !used.has(c.id))
  for (const role of roles) if (!out[role] && rest.length) out[role] = rest.shift()!.id
  return out
}
