import type { AvrMcu } from "@/mcu/avr/mcu"

/** Edges on one pad over `seconds`, from now. */
export function edges(m: AvrMcu, pad: { port: number; pin: number }, seconds: number) {
  m.digitalOut.length = 0
  m.runUntil(m.time + seconds)
  return m.digitalOut.filter((e) => e.pad.port === pad.port && e.pad.pin === pad.pin)
}
