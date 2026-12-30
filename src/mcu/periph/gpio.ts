/**
 * GPIO port (RM0090 §8) and EXTI (§12).
 *
 * Each pin has an outward face for the analog world: what the pad drives (`driveOf`) and a
 * way for the outside to set the sampled input level (`setInput`). Alternate-function pins
 * are driven by whichever peripheral claims them through `afOutputs`.
 */
import { RegBlock, type RegDef } from "./regblock"
import type { Syscfg } from "./misc"
import { bondedF767ZI, PORT_NAMES } from "../pads"

export const GPIO_BASE = 0x40020000
export const GPIO_PORTS = 11 // A..K

/**
 * What a pad presents to the circuit. `high`/`low` are the push-pull driver (or an open-drain
 * pulled low); `pullup`/`pulldown` the weak internal resistors of an undriven pin; a number
 * is a voltage the pad sources (a DAC output); null is floating (input without pulls,
 * analog, or open-drain released).
 */
export type PadDrive = "high" | "low" | "pullup" | "pulldown" | number | null

export type PinChangeListener = (port: number, pin: number, level: boolean) => void

export const RELEASE_HOLDS = 0
export const RELEASE_LOW = 1
export const RELEASE_HIGH = 2
export type ReleaseLevel = typeof RELEASE_HOLDS | typeof RELEASE_LOW | typeof RELEASE_HIGH
export type ReleasedAs = { pullup: ReleaseLevel; pulldown: ReleaseLevel; floating: ReleaseLevel }

export const READS_ONLY_THE_CIRCUIT = 0

export function readbackCode(released: ReleasedAs): number {
  return 1 + released.pullup + 3 * released.pulldown + 9 * released.floating
}

function releaseLevel(code: number, drive: "pullup" | "pulldown" | null): ReleaseLevel {
  const levels = code - 1
  const shift = drive === "pullup" ? 1 : drive === "pulldown" ? 3 : 9
  return (Math.floor(levels / shift) % 3) as ReleaseLevel
}

const REGS: RegDef[] = [
  { name: "MODER", offset: 0x00 },
  { name: "OTYPER", offset: 0x04, rw: 0xffff },
  { name: "OSPEEDR", offset: 0x08 },
  { name: "PUPDR", offset: 0x0c },
  { name: "IDR", offset: 0x10, rw: 0 },
  { name: "ODR", offset: 0x14, rw: 0xffff },
  { name: "BSRR", offset: 0x18 },
  { name: "LCKR", offset: 0x1c, rw: 0x1ffff },
  { name: "AFRL", offset: 0x20 },
  { name: "AFRH", offset: 0x24 },
]

/** Reset values differ per port because of the debug pins (RM0090 §8.4). */
const L4_MODER = [0xabffffff, 0xfffffebf, 0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff, 0x0000000f]
const L4_OSPEEDR = [0x0c000000]
const RESET_MODER = [0xa8000000, 0x00000280, 0, 0, 0, 0, 0, 0, 0, 0, 0]
const RESET_OSPEEDR = [0x0c000000, 0x000000c0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
const RESET_PUPDR = [0x64000000, 0x00000100, 0, 0, 0, 0, 0, 0, 0, 0, 0]
const NEVER = 4
const LCKK = 1 << 16
const ANALOG = 3

function analogPinsOf(moder: number): number {
  let analog = 0
  for (let pin = 0; pin < 16; pin++) if (((moder >>> (pin * 2)) & 3) === ANALOG) analog |= 1 << pin
  return analog
}

const PIN_FIELDS: Record<string, { bits: number; firstPin: number }> = {
  MODER: { bits: 2, firstPin: 0 },
  OTYPER: { bits: 1, firstPin: 0 },
  OSPEEDR: { bits: 2, firstPin: 0 },
  PUPDR: { bits: 2, firstPin: 0 },
  AFRL: { bits: 4, firstPin: 0 },
  AFRH: { bits: 4, firstPin: 8 },
}

const DS11532_UNMODELLED: Record<number, Record<string, string>> = {
  3: {
    PB6: "HDMI-CEC",
    PC0: "DFSDM1_CKIN0", PC1: "DFSDM1_DATAIN0", PC2: "DFSDM1_CKIN1", PC3: "DFSDM1_DATAIN1", PC4: "DFSDM1_CKIN2", PC5: "DFSDM1_DATAIN2",
    PC10: "DFSDM1_CKIN5", PC11: "DFSDM1_DATAIN5",
    PD0: "DFSDM1_CKIN6", PD1: "DFSDM1_DATAIN6", PD3: "DFSDM1_CKOUT", PD6: "DFSDM1_CKIN4", PD7: "DFSDM1_DATAIN4", PD8: "DFSDM1_CKIN3",
    PD9: "DFSDM1_DATAIN3", PD10: "DFSDM1_CKOUT",
  },
  4: {
    PA9: "I2C3_SMBA", PA15: "HDMI-CEC",
    PB5: "I2C1_SMBA", PB12: "I2C2_SMBA",
    PD11: "I2C4_SMBA",
    PF2: "I2C2_SMBA", PF13: "I2C4_SMBA",
  },
  5: {
    PC4: "I2S1_MCK", PC6: "I2S2_MCK", PC9: "I2S_CKIN",
  },
  6: {
    PB0: "DFSDM1_CKOUT", PB1: "DFSDM1_DATIN1", PB2: "SAI1_SD_A", PB6: "DFSDM1_DATIN5", PB7: "DFSDM1_CKIN5", PB8: "DFSDM1_CKIN7",
    PB9: "DFSDM1_DATIN7", PB10: "DFSDM1_DATIN7", PB11: "DFSDM1_CKIN7", PB12: "DFSDM1_DATIN1", PB13: "DFSDM1_CKIN1", PB14: "DFSDM1_DATIN2",
    PB15: "DFSDM1_CKIN2",
    PC0: "DFSDM1_DATIN4", PC1: "SAI1_SD_A", PC2: "DFSDM1_CKOUT", PC7: "I2S3_MCK",
    PD0: "DFSDM1_DATAIN7", PD1: "DFSDM1_CKIN7", PD3: "DFSDM1_DATAIN0", PD4: "DFSDM1_CKIN0", PD6: "SAI1_SD_A", PD7: "DFSDM1_CKIN1",
    PE2: "SAI1_MCLK_A", PE3: "SAI1_SD_B", PE4: "SAI1_FS_A", PE5: "SAI1_SCK_A", PE6: "SAI1_SD_A", PE7: "DFSDM1_DATAIN2",
    PE8: "DFSDM1_CKIN2", PE9: "DFSDM1_CKOUT", PE10: "DFSDM1_DATAIN4", PE11: "DFSDM1_CKIN4", PE12: "DFSDM1_DATAIN5", PE13: "DFSDM1_CKIN5",
    PF6: "SAI1_SD_B", PF7: "SAI1_MCLK_B", PF8: "SAI1_SCK_B", PF9: "SAI1_FS_B", PF13: "DFSDM1_DATAIN6", PF14: "DFSDM1_CKIN6",
    PG7: "SAI1_MCLK_A",
  },
  7: {
    PA0: "USART2_CTS", PA1: "USART2_RTS", PA4: "USART2_CK", PA8: "USART1_CK", PA11: "USART1_CTS", PA12: "USART1_RTS",
    PB12: "USART3_CK", PB13: "USART3_CTS", PB14: "USART3_RTS",
    PC6: "DFSDM1_CKIN3", PC7: "DFSDM1_DATAIN3", PC8: "UART5_RTS", PC9: "UART5_CTS", PC12: "USART3_CK",
    PD3: "USART2_CTS", PD4: "USART2_RTS", PD7: "USART2_CK", PD10: "USART3_CK", PD11: "USART3_CTS", PD12: "USART3_RTS",
    PG8: "SPDIF_RX2", PG9: "SPDIF_RX3", PG11: "SPDIF_RX0", PG12: "SPDIF_RX1",
  },
  8: {
    PA2: "SAI2_SCK_B", PA12: "SAI2_FS_B", PA15: "UART4_RTS",
    PB0: "UART4_CTS", PB14: "UART4_RTS", PB15: "UART4_CTS",
    PC0: "SAI2_FS_B", PC4: "SPDIF_RX2", PC5: "SPDIF_RX3", PC8: "USART6_CK",
    PD7: "SPDIF_RX0", PD8: "SPDIF_RX1", PD14: "UART8_CTS", PD15: "UART8_RTS",
    PE9: "UART7_RTS", PE10: "UART7_CTS",
    PF8: "UART7_RTS", PF9: "UART7_CTS",
    PG7: "USART6_CK", PG8: "USART6_RTS", PG12: "USART6_RTS", PG13: "USART6_CTS", PG15: "USART6_CTS",
  },
  9: {
    PA1: "QUADSPI_BK1_IO3",
    PB2: "QUADSPI_CLK", PB10: "QUADSPI_BK1_NCS",
    PC6: "FMC_NWAIT", PC7: "FMC_NE1", PC8: "FMC_NE2/FMC_NCE", PC9: "QUADSPI_BK1_IO0", PC10: "QUADSPI_BK1_IO1", PC11: "QUADSPI_BK2_NCS",
    PD11: "QUADSPI_BK1_IO0", PD12: "QUADSPI_BK1_IO1", PD13: "QUADSPI_BK1_IO3",
    PE2: "QUADSPI_BK1_IO2",
    PF6: "QUADSPI_BK1_IO3", PF7: "QUADSPI_BK1_IO2", PF10: "QUADSPI_CLK",
    PG9: "QUADSPI_BK2_IO2", PG14: "QUADSPI_BK2_IO3",
  },
  10: {
    PA0: "SAI2_SD_B", PA1: "SAI2_MCK_B", PA3: "OTG_HS_ULPI_D0", PA5: "OTG_HS_ULPI_CK", PA8: "OTG_FS_SOF",
    PB0: "OTG_HS_ULPI_D1", PB1: "OTG_HS_ULPI_D2", PB2: "DFSDM1_CKIN1", PB3: "SDMMC2_D2", PB4: "SDMMC2_D3", PB5: "OTG_HS_ULPI_D7",
    PB6: "QUADSPI_BK1_NCS", PB8: "SDMMC2_D4", PB9: "SDMMC2_D5", PB10: "OTG_HS_ULPI_D3", PB11: "OTG_HS_ULPI_D4", PB12: "OTG_HS_ULPI_D5",
    PB13: "OTG_HS_ULPI_D6", PB14: "SDMMC2_D0", PB15: "SDMMC2_D1",
    PC0: "OTG_HS_ULPI_STP", PC1: "DFSDM1_CKIN4", PC2: "OTG_HS_ULPI_DIR", PC3: "OTG_HS_ULPI_NXT", PC6: "SDMMC2_D6", PC7: "SDMMC2_D7",
    PD6: "DFSDM1_DATAIN1", PD11: "SAI2_SD_A", PD12: "SAI2_FS_A", PD13: "SAI2_SCK_A",
    PE0: "SAI2_MCK_A", PE4: "DFSDM1_DATAIN3", PE5: "DFSDM1_CKIN3", PE6: "SAI2_MCK_B", PE7: "QUADSPI_BK2_IO0", PE8: "QUADSPI_BK2_IO1",
    PE9: "QUADSPI_BK2_IO2", PE10: "QUADSPI_BK2_IO3", PE11: "SAI2_SD_B", PE12: "SAI2_SCK_B", PE13: "SAI2_FS_B", PE14: "SAI2_MCK_B",
    PF8: "QUADSPI_BK1_IO0", PF9: "QUADSPI_BK1_IO1", PF11: "SAI2_SD_B",
    PG9: "SAI2_FS_B", PG10: "SAI2_SD_B", PG11: "SDMMC2_D2",
  },
  11: {
    PA0: "ETH_MII_CRS", PA3: "ETH_MII_COL",
    PB0: "ETH_MII_RXD2", PB1: "ETH_MII_RXD3", PB5: "ETH_PPS_OUT", PB8: "ETH_MII_TXD3", PB9: "I2C4_SMBA", PB10: "ETH_MII_RX_ER",
    PC2: "ETH_MII_TXD2", PC3: "ETH_MII_TX_CLK",
    PD6: "SDMMC2_CK", PD7: "SDMMC2_CMD",
    PE2: "ETH_MII_TXD3",
    PG8: "ETH_PPS_OUT", PG9: "SDMMC2_D0", PG10: "SDMMC2_D1", PG12: "SDMMC2_D3",
  },
  12: {
    PA2: "MDIOS_MDIO", PA4: "OTG_HS_SOF", PA6: "MDIOS_MDC", PA7: "FMC_SDNWE", PA10: "MDIOS_MDIO",
    PB5: "FMC_SDCKE1", PB6: "FMC_SDNE1", PB7: "FMC_NL", PB8: "SDMMC_D4", PB9: "SDMMC_D5", PB12: "OTG_HS_ID",
    PB14: "OTG_HS_DM", PB15: "OTG_HS_DP",
    PC0: "FMC_SDNWE", PC1: "MDIOS_MDC", PC2: "FMC_SDNE0", PC3: "FMC_SDCKE0", PC4: "FMC_SDNE0", PC5: "FMC_SDCKE0",
    PC6: "SDMMC_D6", PC7: "SDMMC_D7", PC8: "SDMMC_D0", PC9: "SDMMC_D1", PC10: "SDMMC_D2", PC11: "SDMMC_D3",
    PC12: "SDMMC_CK",
    PD0: "FMC_D2", PD1: "FMC_D3", PD2: "SDMMC_CMD", PD3: "FMC_CLK", PD4: "FMC_NOE", PD5: "FMC_NWE",
    PD6: "FMC_NWAIT", PD7: "FMC_NE1", PD8: "FMC_D13", PD9: "FMC_D14", PD10: "FMC_D15", PD11: "FMC_A16/FMC_CLE",
    PD12: "FMC_A17/FMC_ALE", PD13: "FMC_A18", PD14: "FMC_D0", PD15: "FMC_D1",
    PE0: "FMC_NBL0", PE1: "FMC_NBL1", PE2: "FMC_A23", PE3: "FMC_A19", PE4: "FMC_A20", PE5: "FMC_A21",
    PE6: "FMC_A22", PE7: "FMC_D4", PE8: "FMC_D5", PE9: "FMC_D6", PE10: "FMC_D7", PE11: "FMC_D8",
    PE12: "FMC_D9", PE13: "FMC_D10", PE14: "FMC_D11", PE15: "FMC_D12",
    PF0: "FMC_A0", PF1: "FMC_A1", PF2: "FMC_A2", PF3: "FMC_A3", PF4: "FMC_A4", PF5: "FMC_A5",
    PF11: "FMC_SDNRAS", PF12: "FMC_A6", PF13: "FMC_A7", PF14: "FMC_A8", PF15: "FMC_A9",
    PG0: "FMC_A10", PG1: "FMC_A11", PG2: "FMC_A12", PG3: "FMC_A13", PG4: "FMC_A14/FMC_BA0", PG5: "FMC_A15/FMC_BA1",
    PG6: "FMC_NE3", PG7: "FMC_INT", PG8: "FMC_SDCLK", PG9: "FMC_NE2/FMC_NCE", PG10: "FMC_NE3", PG12: "FMC_NE4",
    PG13: "FMC_A24", PG14: "FMC_A25", PG15: "FMC_SDNCAS",
  },
  13: {
    PA4: "DCMI_HSYNC", PA6: "DCMI_PIXCLK", PA9: "DCMI_D0", PA10: "DCMI_D1",
    PB5: "DCMI_D10", PB6: "DCMI_D5", PB7: "DCMI_VSYNC", PB8: "DCMI_D6", PB9: "DCMI_D7",
    PC6: "DCMI_D0", PC7: "DCMI_D1", PC8: "DCMI_D2", PC9: "DCMI_D3", PC10: "DCMI_D8", PC11: "DCMI_D4",
    PC12: "DCMI_D9",
    PD2: "DCMI_D11", PD3: "DCMI_D5", PD6: "DCMI_D10",
    PE0: "DCMI_D2", PE1: "DCMI_D3", PE4: "DCMI_D4", PE5: "DCMI_D6", PE6: "DCMI_D7",
    PF10: "DCMI_D11", PF11: "DCMI_D12",
    PG6: "DCMI_D12", PG7: "DCMI_D13", PG9: "DCMI_VSYNC", PG10: "DCMI_D2", PG11: "DCMI_D3", PG15: "DCMI_D13",
  },
}

export function unmodelledF767Pad(port: number, pin: number, af: number) {
  const pad = `P${PORT_NAMES[port]}${pin}`
  const signal = af === 15 && bondedF767ZI(pad) ? "EVENTOUT" : DS11532_UNMODELLED[af]?.[pad]
  return signal && `${pad} AF${af} ${signal}`
}

export class Gpio extends RegBlock {
  readonly index: number
  /** Sampled pad levels, bit per pin; what IDR returns outside analog mode. */
  private input = 0
  private sensed = 0
  private readonly drainSpeed: readonly number[]
  private readonly drainable: number
  private ownHigh = 0
  private draining = 0
  private drainSeen = 0
  private readsOwnDrive = 0
  private readonly readback = new Uint8Array(16)
  private readonly readFrom: (PadDrive | undefined)[] = new Array<PadDrive | undefined>(16).fill(undefined)
  /**
   * Levels driven by peripherals on alternate-function pins (bit per pin), and which pins
   * a peripheral currently claims as outputs. Unclaimed AF pins float.
   */
  afOutputs = 0
  afClaimed = 0
  /** Bumped whenever the outward-facing state may have changed. */
  version = 0
  /** Fired on IDR bit changes for EXTI and the debugger. */
  onInput: PinChangeListener | null = null
  onPad: PinChangeListener | null = null
  onAlternate?: (pin: number, af: number) => void
  /** Fired after a register write that may have changed what the pads drive. */
  onOutput: ((port: number) => void) | null = null

  private analog = 0
  private locked = 0
  private lockStep = 0
  private lockPins = 0
  private readonly l4: boolean
  clocked: () => boolean = () => true
  constructor(index: number, drainSpeed: readonly number[] = [], l4 = false) {
    const regs = l4 ? [...REGS, { name: "BRR", offset: 0x28, rw: 0xffff }, { name: "ASCR", offset: 0x2c, rw: 0xffff }] : REGS
    super(`GPIO${PORT_NAMES[index]}`, (l4 ? 0x48000000 : GPIO_BASE) + index * 0x400, 0x400, regs)
    this.l4 = l4
    this.index = index
    this.drainSpeed = Array.from({ length: 16 }, (_, pin) => drainSpeed[pin] ?? NEVER)
    this.drainable = this.drainSpeed.reduce((mask, speed, pin) => (speed < NEVER ? mask | (1 << pin) : mask), 0)
    this.resetPort()
  }

  /** The sensed input levels are the board's, not the chip's: a reset leaves them alone. */
  reset() {
    super.reset()
    this.afOutputs = 0
    this.afClaimed = 0
    this.resetPort()
  }
  /** Standby: the port's registers reset and the pads float, while the sensed input levels stay known. */
  powerDown() {
    super.reset()
    this.afOutputs = 0
    this.afClaimed = 0
    this.resetPort()
  }
  private resetPort() {
    if (!this.regs) return
    this.regs[0] = (this.l4 ? L4_MODER : RESET_MODER)[this.index] ?? 0
    this.regs[2] = (this.l4 ? L4_OSPEEDR : RESET_OSPEEDR)[this.index] ?? 0
    this.regs[3] = RESET_PUPDR[this.index] ?? 0
    this.analog = analogPinsOf(this.regs[0])
    this.locked = this.lockStep = 0
    this.ownHigh = 0
    this.draining = 0
    this.drainSeen = 0
    this.version++
    this.followOwnDrive()
  }

  protected onRead(d: RegDef, current: number): number {
    if (!this.clocked() || d.name === "BRR") return 0
    if (d.name === "IDR") return this.input & ~this.analog
    if (d.name === "BSRR") return 0
    return current
  }

  private keepLocked(field: { bits: number; firstPin: number }, next: number, old: number): number {
    let frozen = 0
    for (let i = 0; i < 32 / field.bits; i++) if (this.locked & (1 << (field.firstPin + i))) frozen |= ((1 << field.bits) - 1) << (i * field.bits)
    return ((old & frozen) | (next & ~frozen)) >>> 0
  }

  private lockWrite(written: number): number {
    const pins = written & 0xffff
    if (this.locked) return this.regs[7]
    const keyExpected = this.lockStep !== 1
    const inSequence = ((written & LCKK) !== 0) === keyExpected && (this.lockStep === 0 || pins === this.lockPins)
    this.lockStep = inSequence ? this.lockStep + 1 : 0
    this.lockPins = pins
    if (this.lockStep < 3) return pins
    this.lockStep = 0
    this.locked = pins
    return pins | LCKK
  }

  private showDigitalInputs(moder: number) {
    const before = this.analog
    this.analog = analogPinsOf(moder)
    const switched = (before ^ this.analog) & this.input
    if (!switched) return
    for (let pin = 0; pin < 16; pin++) if (switched & (1 << pin)) this.onInput?.(this.index, pin, !(this.analog & (1 << pin)))
  }

  protected onWrite(d: RegDef, next: number, old: number, written: number): number | void {
    if (!this.clocked()) return old
    if (this.locked && PIN_FIELDS[d.name]) next = this.keepLocked(PIN_FIELDS[d.name], next, old)
    switch (d.name) {
      case "LCKR":
        return this.lockWrite(written)
      case "BRR":
      case "BSRR": {
        if (d.name === "BRR") written <<= 16
        // Set bits win over reset bits (RM0090: BSx has priority).
        const set = written & 0xffff
        const clr = (written >>> 16) & 0xffff
        const odr = ((this.regs[5] & ~clr) | set) & 0xffff
        if (odr !== this.regs[5]) {
          this.regs[5] = odr
          this.version++
          this.onOutput?.(this.index)
          this.followOwnDrive()
        }
        return 0
      }
      case "MODER":
      case "OTYPER":
      case "PUPDR":
      case "ODR":
      case "AFRL":
      case "AFRH":
        if (next !== old) {
          // Store first: the listener reads the pads' new drive (a pin switched from input to
          // output must go out as an edge now, not at the next ODR write).
          this.regs[d.offset >>> 2] = next >>> 0
          this.version++
          if (d.name === "MODER") this.showDigitalInputs(next)
          if (this.onAlternate && (d.name === "MODER" || d.name === "AFRL" || d.name === "AFRH")) {
            const { bits, firstPin } = PIN_FIELDS[d.name]
            const mask = (1 << bits) - 1
            for (let i = 0; i < 32 / bits; i++) {
              const pin = firstPin + i
              if (((next ^ old) >>> (bits * i)) & mask && this.mode(pin) === 2) this.onAlternate(pin, this.af(pin))
            }
          }
          this.onOutput?.(this.index)
          this.followOwnDrive()
        }
        return next
      case "OSPEEDR":
        return next
    }
  }

  // --- pin-level view ------------------------------------------------------------------

  mode(pin: number): 0 | 1 | 2 | 3 {
    return ((this.regs[0] >>> (pin * 2)) & 3) as 0 | 1 | 2 | 3
  }
  openDrain(pin: number) {
    return (this.regs[1] & (1 << pin)) !== 0
  }
  pull(pin: number): 0 | 1 | 2 | 3 {
    return ((this.regs[3] >>> (pin * 2)) & 3) as 0 | 1 | 2 | 3
  }
  odr(pin: number) {
    return (this.regs[5] & (1 << pin)) !== 0
  }
  af(pin: number) {
    const reg = pin < 8 ? this.regs[8] : this.regs[9]
    return (reg >>> ((pin & 7) * 4)) & 0xf
  }
  speed(pin: number) {
    return (this.regs[2] >>> (pin * 2)) & 3
  }

  padDrive(pin: number): PadDrive {
    const bit = 1 << pin
    if (!(this.draining & bit)) return this.driveOf(pin)
    this.drainSeen |= bit
    return "pulldown"
  }
  settleDrains() {
    if (!this.drainSeen) return
    this.draining &= ~this.drainSeen
    this.drainSeen = 0
    this.version++
  }

  /** What the pad drives right now. */
  driveOf(pin: number): PadDrive {
    const mode = this.mode(pin)
    const pull = this.pull(pin)
    const weak: PadDrive = pull === 1 ? "pullup" : pull === 2 ? "pulldown" : null
    switch (mode) {
      case 0: // input
        return weak
      case 3: // analog
        return null
      case 1: {
        const level = this.odr(pin)
        if (this.openDrain(pin)) return level ? weak : "low"
        return level ? "high" : "low"
      }
      default: {
        // alternate function: driven by the owning peripheral, else floating (with pulls)
        if (!(this.afClaimed & (1 << pin))) return weak
        const level = (this.afOutputs & (1 << pin)) !== 0
        if (this.openDrain(pin)) return level ? weak : "low"
        return level ? "high" : "low"
      }
    }
  }

  /** The outside world reports the sampled level of a pad, which makes it a sensed pin. */
  setInput(pin: number, level: boolean) {
    this.sensed |= 1 << pin
    this.sense(pin, level)
  }
  setSensed(mask: number) {
    this.sensed = mask & 0xffff
    this.followOwnDrive()
  }
  private sense(pin: number, level: boolean) {
    const bit = 1 << pin
    const cur = (this.input & bit) !== 0
    if (cur === level) return
    this.input = level ? this.input | bit : this.input & ~bit
    this.onPad?.(this.index, pin, level)
    if (!(this.analog & bit)) this.onInput?.(this.index, pin, level)
  }
  private followOwnDrive() {
    if (!this.regs) return
    for (let pin = 0; pin < 16; pin++) {
      const bit = 1 << pin
      const sensed = (this.sensed & bit) !== 0
      if (sensed && !(this.drainable & bit) && !(this.readsOwnDrive & bit)) continue
      const drive = this.driveOf(pin)
      const drains = this.releaseDrains(pin, drive)
      if (sensed) {
        if (this.readsOwnDrive & bit) this.readBack(pin, drive, drains)
        continue
      }
      if (drive === "high" || drive === "pullup") this.sense(pin, true)
      else if (drive === "low" || drive === "pulldown" || drains) this.sense(pin, false)
    }
  }
  private releaseDrains(pin: number, drive: PadDrive) {
    const bit = 1 << pin
    if (!(this.drainable & bit)) return false
    const wasHigh = (this.ownHigh & bit) !== 0
    this.ownHigh = drive === "high" ? this.ownHigh | bit : this.ownHigh & ~bit
    if (drive !== null) {
      this.draining &= ~bit
      this.drainSeen &= ~bit
      return false
    }
    const drains = wasHigh && this.speed(pin) >= this.drainSpeed[pin]
    if (drains && this.sensed & bit) this.draining |= bit
    return drains
  }
  inputLevel(pin: number) {
    return (this.input & (1 << pin)) !== 0
  }

  setReadback(pin: number, code: number) {
    if (this.readback[pin] === code) return
    const bit = 1 << pin
    this.readback[pin] = code
    this.readsOwnDrive = code === READS_ONLY_THE_CIRCUIT ? this.readsOwnDrive & ~bit : this.readsOwnDrive | bit
    this.readFrom[pin] = this.regs ? this.currentDrive(pin) : undefined
  }
  readsBack(pin: number) {
    return (this.readsOwnDrive & (1 << pin)) !== 0
  }
  currentDrive(pin: number): PadDrive {
    return this.draining & (1 << pin) ? "pulldown" : this.driveOf(pin)
  }

  private readBack(pin: number, drive: PadDrive, drains: boolean) {
    if (drive === this.readFrom[pin] && !drains) return
    this.readFrom[pin] = drive
    if (drive === "high") this.sense(pin, true)
    else if (drive === "low" || drains) this.sense(pin, false)
    else if (typeof drive !== "number") {
      const level = releaseLevel(this.readback[pin], drive)
      if (level !== RELEASE_HOLDS) this.sense(pin, level === RELEASE_HIGH)
    }
  }

  /** A peripheral drives an AF pin (claim = true) or releases it. */
  setAfOutput(pin: number, level: boolean, claim = true) {
    const bit = 1 << pin
    const before = this.afOutputs | (this.afClaimed << 16)
    this.afOutputs = level ? this.afOutputs | bit : this.afOutputs & ~bit
    this.afClaimed = claim ? this.afClaimed | bit : this.afClaimed & ~bit
    if (before !== (this.afOutputs | (this.afClaimed << 16))) {
      this.version++
      if (!(this.sensed & bit)) this.followOwnDrive()
      else {
        const drive = this.driveOf(pin)
        const drains = this.releaseDrains(pin, drive)
        if (this.readsOwnDrive & bit) this.readBack(pin, drive, drains)
      }
    }
  }
}

// --- EXTI ---------------------------------------------------------------------------------

/** EXTI line → NVIC interrupt number (RM0090 table 62). */
export function extiIrq(line: number): number {
  if (line < 5) return 6 + line
  if (line < 10) return 23
  if (line < 16) return 40
  switch (line) {
    case 16:
      return 1 // PVD
    case 17:
      return 41 // RTC alarm
    case 18:
      return 42 // USB OTG FS wakeup
    case 21:
      return 2 // RTC tamper
    case 22:
      return 3 // RTC wakeup
    default:
      return -1
  }
}

const L4_INTERNAL_LINE_IRQ: Record<number, number> = { 16: 1, 18: 41, 19: 2, 20: 3, 21: 64, 22: 64, 35: 1, 36: 1, 37: 1, 38: 1 }

type ExtiBank = { at: number; suffix: string; configurable: number; direct: number }
export type ExtiMap = { base: number; banks: ExtiBank[]; irq: (line: number) => number }

export function f4ExtiMap(lines: number, irqs?: Record<number, number>): ExtiMap {
  return { base: 0x40013c00, banks: [{ at: 0, suffix: "", configurable: 2 ** lines - 1, direct: 0 }], irq: (line) => irqs?.[line] ?? extiIrq(line) }
}

export const L4_EXTI_MAP: ExtiMap = {
  base: 0x40010400,
  banks: [
    { at: 0x00, suffix: "1", configurable: 0x007dffff, direct: 0xff820000 },
    { at: 0x20, suffix: "2", configurable: 0x00000078, direct: 0x00000087 },
  ],
  irq: (line) => (line < 16 ? extiIrq(line) : (L4_INTERNAL_LINE_IRQ[line] ?? -1)),
}

const IMR = 0
const EMR = 1
const RTSR = 2
const FTSR = 3
const SWIER = 4
const PR = 5

export class Exti extends RegBlock {
  private raise: (irq: number) => void
  private syscfg: Syscfg
  private readonly map: ExtiMap

  constructor(syscfg: Syscfg, raise: (irq: number) => void, map = f4ExtiMap(23)) {
    super(
      "EXTI",
      map.base,
      0x400,
      map.banks.flatMap(({ at, suffix, configurable, direct }) => {
        const masks = (configurable | direct) >>> 0
        return [
          { name: `IMR${suffix}`, offset: at, reset: direct, rw: masks },
          { name: `EMR${suffix}`, offset: at + 0x04, rw: masks },
          { name: `RTSR${suffix}`, offset: at + 0x08, rw: configurable },
          { name: `FTSR${suffix}`, offset: at + 0x0c, rw: configurable },
          { name: `SWIER${suffix}`, offset: at + 0x10, rw: configurable },
          { name: `PR${suffix}`, offset: at + 0x14, rw: 0, w1c: configurable },
        ]
      }),
    )
    this.syscfg = syscfg
    this.raise = raise
    this.map = map
  }

  private reg(line: number, which: number): number {
    return (this.map.banks[line >>> 5].at >>> 2) + which
  }
  private isSet(line: number, which: number): boolean {
    return (this.regs[this.reg(line, which)] & (1 << (line & 31))) !== 0
  }

  protected onWrite(d: RegDef, next: number, old: number, written: number): number | void {
    const bank = d.offset >>> 5
    const which = (d.offset & 0x1f) >>> 2
    if (which === SWIER) {
      // Rising edge on a SWIER bit triggers the line.
      const newly = next & ~old
      for (let bit = 0; bit < 32; bit++) if (newly & (1 << bit)) this.trigger(32 * bank + bit)
      return
    }
    // Clearing the pending bit also clears SWIER for that line.
    if (which === PR) this.regs[(this.map.banks[bank].at >>> 2) + SWIER] &= ~written
  }

  /** A line in event mode fired: a WFE wake-up event for the core. */
  onEvent: () => void = () => {}
  /** A line fired with its interrupt or event mask set: what wakes the chip from Stop and Standby. */
  onWake: (line: number) => void = () => {}
  onLine: (line: number) => void = () => {}

  /**
   * An edge arrived on a line: pend the interrupt when IMR allows it (PR is set only then),
   * send an event when EMR does (RM0090 §12.2.5).
   */
  trigger(line: number) {
    this.onLine(line)
    const irqMode = this.isSet(line, IMR)
    const eventMode = this.isSet(line, EMR)
    if (irqMode) {
      this.regs[this.reg(line, PR)] |= 1 << (line & 31)
      const irq = this.map.irq(line)
      if (irq >= 0) this.raise(irq)
    }
    if (eventMode) this.onEvent()
    if (irqMode || eventMode) this.onWake(line)
  }

  /** A peripheral's rising edge on an internal line (RTC alarm 17, wake-up 22): armed by RTSR. */
  event(line: number) {
    if (this.isSet(line, RTSR)) this.trigger(line)
  }

  edge(line: number, rising: boolean) {
    if (this.isSet(line, rising ? RTSR : FTSR)) this.trigger(line)
  }

  wakeFromStop(line: number): boolean {
    const irqMode = this.isSet(line, IMR)
    const eventMode = this.isSet(line, EMR)
    if (eventMode) this.onEvent()
    if (irqMode || eventMode) this.onWake(line)
    return irqMode
  }

  pendingLines(): boolean {
    return this.map.banks.some(({ at }) => this.regs[(at >>> 2) + PR] !== 0)
  }

  /** A GPIO input changed; fire when this port is selected for the line and the edge is armed. */
  onPinChange(port: number, pin: number, level: boolean) {
    if (pin > 15 || this.syscfg.extiPort(pin) !== port) return
    this.edge(pin, level)
  }
}
