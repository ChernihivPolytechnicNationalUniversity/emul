export const IRQ = { TIMER0: 0, TIMER1: 4, PWM_WRAP: 8, DMA: 10, USB: 14, PIO: 15, IO_BANK0: 21, SIO_FIFO: 25, SIO_BELL: 26, MTIMECMP: 29, CLOCKS: 30, SPI: 31, UART: 33, ADC: 35, I2C: 36, TRNG: 39, POWMAN_POWER: 44, POWMAN_TIMER: 45 } as const
export const PINS = 30
export const FLASH = 0x10000000
export const SRAM = 0x20000000
export const SRAM_SIZE = 0x82000
export const XOSC_HZ = 12e6
export const NEVER = Infinity

/** What a peripheral needs of the chip around it. */
export interface Soc {
  /** Seconds since the chip was powered. */
  readonly time: number
  readonly peripheralHz: number
  readonly systemHz: number
  /** clk_sys cycles, counted on through a change of frequency. */
  readonly cycle: number
  timeAt(cycle: number): number
  clock(name: "adc" | "usb" | "hstx" | "ref"): number
  reschedule(): void
  /** The level of an interrupt line; `core` for a line each core has of its own. */
  interrupt(line: number, on: boolean, core?: number): void
  /** A request line to the DMA may have moved. */
  requestChanged(): void
}

export interface Peripheral {
  readonly expiry: number
  expire(): void
  reset(): void
  read(offset: number): number
  /** A read that changes nothing, for the debugger; a block whose reads never do has none. */
  peek?(offset: number): number
  write(offset: number, value: number): void
}
