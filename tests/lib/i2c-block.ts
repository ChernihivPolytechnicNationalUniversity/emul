import type { I2c } from "@/mcu/periph/i2c"

/** Clocks a bare I²C block on, from one of its own events to the next and never over `step` cycles at once. */
export function i2cClock(i2c: I2c, hclk: number, step: number) {
  let cycles = 0
  return {
    now: () => cycles / hclk,
    run(seconds: number, until: () => boolean = () => false) {
      const end = cycles + seconds * hclk
      while (cycles < end && !until()) {
        const n = Math.min(i2c.cyclesUntilEvent(), step)
        cycles += n
        i2c.tick(n)
      }
      return until()
    },
  }
}
