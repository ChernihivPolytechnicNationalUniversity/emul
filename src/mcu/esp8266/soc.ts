export interface Soc {
  readonly apb: number
  reschedule(): void
  levelChanged(): void
  frc1Fired(level: boolean): void
  frc2Fired(): void
  padsChanged(mask: number): void
  unsupported(block: string): void
}

export const INT = { MAC: 0, SLC: 1, SPI: 2, GPIO: 4, UART: 5, CCOMPARE: 6, SOFT: 7, WDT: 8, FRC1: 9, FRC2: 10, NMI: 14 } as const
export const APB_HZ = 80e6
export const FLASH = 0x40200000
export const FLASH_WINDOW = 0x100000
