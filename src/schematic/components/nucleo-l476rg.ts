import { STM32L476RG } from "@/mcu/chip"
import { DOCS } from "../datasheets/docs"
import type { ComponentDef } from "../types"
import { nucleo64 } from "./nucleo-64"
import { nucleoF446re } from "./nucleo-f446re"

const test = "tests/boards/nucleo-l476rg.test.ts"
const peripheralTest = "tests/chips/stm32l476-peripherals.test.ts"

export const nucleoL476rg = nucleo64({
  id: "nucleo-l476rg",
  name: "Nucleo-L476RG",
  chip: STM32L476RG,
  card: { mhz: 80, memory: "1 MB / 128 KB" },
  contacts: {
    "CN5-2": { fn: "TIM3_CH2" },
    "CN5-3": { fn: "TIM4_CH1 or SPI1_CS" },
    "CN5-4": { fn: "TIM17_CH1 or SPI1_MOSI" },
    "CN7-29": { mcu: "PH0" },
    "CN8-1": { fn: "ADC12_IN5" },
    "CN8-2": { fn: "ADC12_IN6" },
    "CN8-3": { fn: "ADC12_IN9" },
    "CN8-4": { fn: "ADC12_IN15" },
    "CN8-5": { fn: "ADC123_IN2" },
    "CN8-6": { fn: "ADC123_IN1" },
    "CN10-18": { label: "PB11", mcu: "PB11", kind: "digital" },
  },
  hse: null,
  vcapFarads: null,
  records: {
    maker: "STMicroelectronics",
    docs: [DOCS["st-um1724"], DOCS["st-mb1136-sch"], DOCS["st-ds10198"], DOCS["st-rm0351"]],
    specs: [],
    characteristics: [
      { kind: "clock", value: { max: 80e6 }, cite: { doc: "st-ds10198", page: 1, at: "Features" } },
      { kind: "flash", value: { typ: 1048576 }, cite: { doc: "st-ds10198", page: 15, at: "Table 2" } },
      { kind: "ram", value: { typ: 131072 }, cite: { doc: "st-ds10198", page: 1, at: "Features" } },
      { kind: "ioLevel", value: { typ: 3.3 }, limit: { max: 4 }, cite: { page: 53, at: "Table 23" }, limitCite: { doc: "st-ds10198", page: 111, at: "Table 20" } },
      { kind: "input", value: { min: 7, max: 12 }, cite: { page: 22, at: "Table 7 VIN" } },
      { kind: "ioPins", value: { typ: 51 }, cite: { doc: "st-ds10198", page: 16, at: "Table 2" } },
    ],
    modelled: [
      { what: "MSI and 80 MHz PLL", test },
      { what: "Header pins and solder bridges", test },
      { what: "Green LED LD2 on PA5", test },
      { what: "USER and RESET buttons", test },
      { what: "Power jumpers JP5 and JP6", test },
      { what: "ST-LINK virtual COM port", test },
      { what: "ADC1 scanning and TIM2 PWM", test },
      { what: "I²C1 EEPROM and SPI1 loopback", test },
      { what: "DMA1 and DMA2 channels", test: peripheralTest },
      { what: "Simultaneous ADC1 and ADC2 sampling", test: peripheralTest },
      { what: "DAC outputs on PA4/PA5", test: peripheralTest },
      { what: "Flash page erase and programming", test: peripheralTest },
    ],
    notModelled: [
      { what: "ST-LINK debug and SWD protocol" }, { what: "ST-LINK lamp LD1" },
      { what: "USB current request and JP1" }, { what: "Target USB and SDMMC" },
      { what: "ADC differential and interleaved modes" }, { what: "Analog comparator and op-amp blocks" },
      { what: "Flash option programming and ECC" }, { what: "Regulator thermal shutdown" },
    ],
  },
})

export const defs: ComponentDef[] = [nucleoL476rg, nucleoF446re]
