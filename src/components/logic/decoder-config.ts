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
