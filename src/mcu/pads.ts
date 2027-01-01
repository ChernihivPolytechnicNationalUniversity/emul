/**
 * Pad names: "PA5" is port A, pin 5. A module of its own so the page can name pads without
 * importing the SoC model, which would also make the bundler place every module the debugger
 * shares with the core (the decoder, the DWARF reader) in the page's own chunk.
 */
import type { AfMap } from "./chip"

export const PORT_NAMES = "ABCDEFGHIJK"

export type PadRef = { port: number; pin: number }

/** Analog-only pins with no port behind them (an AVR's ADC6/ADC7): "ADC6" is { port: 15, pin: 6 }. */
export const ANALOG_PORT = 15

/** Families whose pads are plain numbers, "GPIO16". */
const NUMBERED: ReadonlySet<string> = new Set(["esp8266", "rp2350", "bl616"])
const GPIO_NUMBERS = 48
/** The RP2350's debug pads and the lines of the radio chip beside it, numbered on from its GPIOs. */
const OTHER_PADS = ["SWCLK", "SWDIO", "WL_GPIO0", "WL_GPIO1", "WL_GPIO2"]

/** "PA5" → { port: 0, pin: 5 }; an ESP8266's "GPIO16" → { port: 1, pin: 0 }; a PIC's "RB3" → { port: 1, pin: 3 }; "ADC6" → an analog-only pin. */
export function parsePad(name: string): PadRef | null {
  const a = /^ADC(\d{1,2})$/.exec(name)
  if (a) return Number(a[1]) < 16 ? { port: ANALOG_PORT, pin: Number(a[1]) } : null
  const g = /^GPIO(\d{1,2})$/.exec(name)
  if (g) return Number(g[1]) < GPIO_NUMBERS ? { port: Number(g[1]) >> 4, pin: Number(g[1]) & 15 } : null
  if (OTHER_PADS.includes(name)) return { port: GPIO_NUMBERS >> 4, pin: OTHER_PADS.indexOf(name) }
  const m = /^[PR]([A-K])(\d{1,2})$/.exec(name)
  if (!m) return null
  const pin = Number(m[2])
  if (pin > 15) return null
  return { port: PORT_NAMES.indexOf(m[1]), pin }
}
export function padName(p: PadRef, family?: string) {
  if (p.port === ANALOG_PORT) return `ADC${p.pin}`
  if (family === "rp2350" && p.port === GPIO_NUMBERS >> 4) return OTHER_PADS[p.pin]
  if (family && NUMBERED.has(family)) return `GPIO${p.port * 16 + p.pin}`
  return `P${PORT_NAMES[p.port]}${p.pin}`
}

export type AfPadTable = Record<string, string | string[]>

export const F446RE_GPIO_MASKS = [0xffff, 0xf7ff, 0xffff, 4, 0, 0, 0, 3]

export function bondedF446RE(pad: string) {
  const ref = parsePad(pad)
  return !!ref && !!(F446RE_GPIO_MASKS[ref.port] & (1 << ref.pin))
}

export function bondedF767ZI(pad: string) {
  return /^P(?:[A-G]\d+|H[01])(?:$|\/)/.test(pad)
}

export function parseAfPads(spec: string | string[] | undefined, map?: AfMap) {
  const out: { tag: string; port: number; pin: number; af: number }[] = []
  if (!spec) return out
  for (const row of Array.isArray(spec) ? spec : [spec]) {
    const at = row.lastIndexOf("@")
    const af = Number(row.slice(at + 1))
    for (const group of row.slice(0, at).split(";")) {
      const [tag, ...pads] = group.trim().split(/\s+/)
      for (const entry of pads) {
        const [pad, override] = entry.split("@")
        if (map === "f446" && !bondedF446RE(pad)) continue
        if (map === "f76x" && !bondedF767ZI(pad)) continue
        out.push({ tag, ...parsePad(pad)!, af: override ? Number(override) : af })
      }
    }
  }
  return out
}
