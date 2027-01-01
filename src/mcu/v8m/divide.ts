/** Cycles of SDIV and UDIV by their operands (RP2350 datasheet, 3.7.4.9.4); a zero operand, which the datasheet leaves out, counts as one. */
export function divideCycles(dividend: number, divisor: number, signed: boolean) {
  const size = (v: number) => Math.max(1, 32 - Math.clz32(signed ? Math.abs(v | 0) : v))
  const n = size(dividend) - size(divisor)
  return n < 0 ? 2 : 4 + (n >> 2)
}
