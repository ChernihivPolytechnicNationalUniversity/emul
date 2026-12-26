import { defs as addressable } from "@/schematic/components/addressable"
import { defs as avrChips } from "@/schematic/components/avr-chip"
import { defs as eeproms } from "@/schematic/components/eeprom"
import { defs as esp01 } from "@/schematic/components/esp-01"
import { defs as esp12e } from "@/schematic/components/esp-12e"
import { defs as shiftRegisters } from "@/schematic/components/hc595"
import { defs as lcdModules } from "@/schematic/components/lcd1602"
import { defs as timers } from "@/schematic/components/ne555"
import { defs as oledModules } from "@/schematic/components/oled"
import { defs as picChips } from "@/schematic/components/pic-chip"
import { defs as powerIcs } from "@/schematic/components/power-ics"
import { defs as stm32Chips } from "@/schematic/components/stm32-chip"
import { defs as ttlChips } from "@/schematic/components/ttl"

export const icCatalogue = [
  ...esp12e, ...esp01,
  ...stm32Chips, ...avrChips, ...picChips, ...eeproms, ...shiftRegisters, ...ttlChips, ...timers,
  ...addressable, ...powerIcs, ...lcdModules, ...oledModules,
].filter(d => d.ic && !d.retired)
