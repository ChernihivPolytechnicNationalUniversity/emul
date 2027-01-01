import { RP2350_BLOCKS } from "./rp2350/blocks"

/** Where each block starts, and how far one reaches when `sizes` does not say. */
export type BlockMap = { blocks: readonly [base: number, name: string][]; span: number; sizes?: Record<string, number> }

/**
 * Names of the peripheral blocks in the STM32F4/F7 memory map, so an access to something the
 * emulator does not model can be reported as "SPI1" rather than as an address. Bases are the
 * same on both families for every block listed (RM0090 Table 1, RM0385 Table 1); the few
 * family-specific blocks carry both names.
 */
const BLOCKS: BlockMap["blocks"] = [
  [0x40000000, "TIM2"], [0x40000400, "TIM3"], [0x40000800, "TIM4"], [0x40000c00, "TIM5"],
  [0x40001000, "TIM6"], [0x40001400, "TIM7"], [0x40001800, "TIM12"], [0x40001c00, "TIM13"],
  [0x40002000, "TIM14"], [0x40002400, "LPTIM1"], [0x40002800, "RTC"], [0x40002c00, "WWDG"],
  [0x40003000, "IWDG"], [0x40003400, "I2S2ext"], [0x40003800, "SPI2"], [0x40003c00, "SPI3"],
  [0x40004000, "I2S3ext/SPDIFRX"], [0x40004400, "USART2"], [0x40004800, "USART3"], [0x40004c00, "UART4"],
  [0x40005000, "UART5"], [0x40005400, "I2C1"], [0x40005800, "I2C2"], [0x40005c00, "I2C3"],
  [0x40006000, "I2C4"], [0x40006400, "CAN1"], [0x40006800, "CAN2"], [0x40006c00, "CEC"],
  [0x40007000, "PWR"], [0x40007400, "DAC"], [0x40007800, "UART7"], [0x40007c00, "UART8"],
  [0x40010000, "TIM1"], [0x40010400, "TIM8"], [0x40011000, "USART1"], [0x40011400, "USART6"],
  [0x40012000, "ADC1"], [0x40012100, "ADC2"], [0x40012200, "ADC3"], [0x40012300, "ADC common"],
  [0x40012c00, "SDIO/SDMMC1"], [0x40013000, "SPI1"], [0x40013400, "SPI4"], [0x40013800, "SYSCFG"],
  [0x40013c00, "EXTI"], [0x40014000, "TIM9"], [0x40014400, "TIM10"], [0x40014800, "TIM11"],
  [0x40015000, "SPI5"], [0x40015400, "SPI6"], [0x40015800, "SAI1"], [0x40015c00, "SAI2"],
  [0x40016800, "LTDC"], [0x40020000, "GPIOA"], [0x40020400, "GPIOB"], [0x40020800, "GPIOC"],
  [0x40020c00, "GPIOD"], [0x40021000, "GPIOE"], [0x40021400, "GPIOF"], [0x40021800, "GPIOG"],
  [0x40021c00, "GPIOH"], [0x40022000, "GPIOI"], [0x40022400, "GPIOJ"], [0x40022800, "GPIOK"],
  [0x40023000, "CRC"], [0x40023800, "RCC"], [0x40023c00, "FLASH"], [0x40024000, "BKPSRAM"],
  [0x40026000, "DMA1"], [0x40026400, "DMA2"], [0x40028000, "ETH"], [0x4002b000, "DMA2D"],
  [0x40040000, "USB OTG HS"], [0x50000000, "USB OTG FS"], [0x50050000, "DCMI"], [0x50060000, "CRYP"],
  [0x50060400, "HASH"], [0x50060800, "RNG"],
]
const STM32: BlockMap = { blocks: BLOCKS, span: 0x400, sizes: { "USB OTG HS": 0x40000, "USB OTG FS": 0x40000, ETH: 0x2000, DMA1: 0x400, DMA2: 0x400 } }
/** The maps of the chips that are not an STM32, by the start of the chip's name. */
const MAPS: [RegExp, BlockMap][] = [[/^rp2350/i, RP2350_BLOCKS]]

export type BlockWindow = [base: number, name: string, size?: number]

export const RM0390_WINDOWS: BlockWindow[] = [
  [0x40004000, "SPDIFRX"], [0x40006000, "FMPI2C1"], [0x40012c00, "SDIO"],
  [0x40015c00, "SAI2 (unavailable on RE)"], [0xa0000000, "FMC (unavailable on RE)", 0x1000],
  [0x90000000, "QUADSPI memory", 0x10000000], [0xa0001000, "QUADSPI", 0x1000],
  [0x40002400, ""], [0x40003400, ""], [0x40007800, "", 0x800], [0x40015000, "", 0x800],
  [0x40016800, ""], [0x40022000, "", 0xc00], [0x40028000, "", 0x2000],
  [0x4002b000, "", 0xc00], [0x50060000, "", 0xc00],
]

export const RM0410_WINDOWS: BlockWindow[] = [
  [0x40003400, "CAN3"], [0x40004000, "SPDIFRX"], [0x40011c00, "SDMMC2"], [0x40012c00, "SDMMC1"],
  [0x40017400, "DFSDM1"], [0x40017800, "MDIOS"], [0x50051000, "JPEG", 0x1000],
  [0x90000000, "QUADSPI memory", 0x10000000], [0xa0001000, "QUADSPI", 0x1000],
]

export function windowAt(addr: number, windows?: BlockWindow[]) {
  return windows?.find(([base, , size = 0x400]) => addr >= base && addr < base + size)
}

/** Block name for a peripheral-window address, or the address in hex when none is known. */
export function blockName(addr: number, windows?: BlockWindow[], chip = ""): string {
  const override = windowAt(addr, windows)
  if (override) return override[1] || `0x${(addr >>> 0).toString(16).padStart(8, "0")}`
  const { blocks, span, sizes } = MAPS.find(([name]) => name.test(chip))?.[1] ?? STM32
  let best: [number, string] | null = null
  for (const b of blocks) if (b[0] <= addr && (!best || b[0] > best[0])) best = b
  if (best && addr < best[0] + (sizes?.[best[1]] ?? span)) return best[1]
  return `0x${(addr >>> 0).toString(16).padStart(8, "0")}`
}
