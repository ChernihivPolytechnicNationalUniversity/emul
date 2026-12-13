import type { LinePad, McuStatus } from "./loop"
import type { UsartLine } from "./core-host"
import { STANDARD_BAUDS } from "./uart-baud"

/**
 * A serial line as the firmware set it up, read off the MCU's USART model rather than measured:
 * the rate the clock tree really gives, the frame, the inversion. The PC port's diagnosis and the
 * analyser's UART decoder take the rate from here first; measuring the edges (`estimateBaud`) is
 * the fallback for a line no USART drives (SoftwareSerial, a bit-banged pin, a part with no model).
 */

/** Rates closer than this are one rate: an Uno's 117 647 Bd works on a 115 200 port (+2.1 %). */
export const SAME_RATE = 0.03

/** "8N1" for a line as configured. */
export function lineFrame(u: Pick<UsartLine, "dataBits" | "parity" | "stopBits">): string {
  return `${u.dataBits}${u.parity === "none" ? "N" : u.parity === "even" ? "E" : "O"}${u.stopBits}`
}

/** A rate as a port would offer it: "9600", not "9615.4". */
export function nominalBaud(baud: number): number {
  const near = STANDARD_BAUDS.find((b) => Math.abs(baud - b) / b <= SAME_RATE)
  return near ?? Math.round(baud)
}

const samePad = (a: LinePad["pad"], b: LinePad["pad"]) => a.port === b.port && a.pin === b.pin

/** The USART on a line, as the firmware runs it: which MCU and unit, its rate (nominal and actual), frame and inversion. */
export type LineUsart = { mcu: string; name: string; baud: number; actual: number; frame: string; invert: boolean; dir: "tx" | "rx" }

/**
 * The USART that owns one of `pads` now: enabled, the pin switched to it, and with a rate. A pad it
 * sends on wins over one it listens on (the transmitter is the line's source); null when none.
 */
export function usartOnLine(pads: readonly LinePad[], mcu: (object: string) => McuStatus | undefined): LineUsart | null {
  let listener: LineUsart | null = null
  for (const { mcu: object, pad } of pads) {
    const st = mcu(object)
    if (!st?.running) continue
    for (const u of st.uarts ?? []) {
      if (!u.enabled || !u.baud) continue
      for (const p of u.pads) {
        if (!p.routed || !samePad(p.pad, pad) || !(p.dir === "tx" ? u.tx : u.rx)) continue
        const found: LineUsart = { mcu: object, name: u.name, baud: nominalBaud(u.baud), actual: u.baud, frame: lineFrame(u), invert: u.invert, dir: p.dir }
        if (p.dir === "tx") return found
        listener ??= found
      }
    }
  }
  return listener
}
