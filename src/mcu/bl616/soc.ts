export const IRQ = { SOFTWARE: 3, CORET: 7, SDIO: 23, SEC1: 25, SEC0: 26, CDET1: 27, CDET0: 28, SF1: 29, SF0: 30, DMA: 31, IR_RX: 36, USB: 37, GPADC: 41, EFUSE: 42, SPI: 43, UART: 44, GPIO_FIFO: 47, I2C0: 48, PWM: 49, TIMER: 52, WDT: 54, I2C1: 55, I2S: 56, GPIO: 60, PDS: 66, HBN0: 67, HBN1: 68, PAN: 64, BOD: 69, WIFI: 70, BLUETOOTH: 61 } as const
export const PINS = 35
/** The pins the QFN40 package brings out (BL616 datasheet 2.5, chapter 3). */
export const BONDED = [0, 1, 2, 3, 10, 11, 12, 13, 14, 15, 16, 17, 20, 21, 22, 27, 28, 29, 30] as const
export const FLASH = 0xa0000000
export const RAM = 0x20fc0000
export const RAM_SIZE = 480 * 1024
export const HBN_RAM = 0x20010000
export const HBN_RAM_SIZE = 4096
/** The address bits that only choose between views of one memory: cached or not, and the bus remap. */
export const FOLD = ~0x42000000
export const RC_HZ = 32e6
export const XTAL_HZ = 40e6
export const SLOW_HZ = 32768
export const NEVER = Infinity

/** What a peripheral needs of the chip around it. */
export interface Soc {
  readonly time: number
  readonly systemHz: number
  readonly busHz: number
  readonly xclkHz: number
  reschedule(): void
  interrupt(line: number, on: boolean): void
  requestChanged(): void
}

export interface Peripheral {
  readonly expiry: number
  expire(): void
  reset(): void
  read(offset: number): number
  write(offset: number, value: number): void
}
