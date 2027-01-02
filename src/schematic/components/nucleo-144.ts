import type { ChipProfile } from "@/mcu/chip"
import { BoardIcon } from "../icons"
import { mcuModel } from "../mcu-model"
import { boardDef, count, vertical, type BoardPart, type BoardPin } from "../boards/board-def"
import layout from "../boards/nucleo-f429zi"
import type { BoardCard, ComponentDef, Datasheet, Element, ModelElement, PinKind, Side } from "../types"
import { LED_COLORS } from "./basic"

type Row = [pin: number, label: string, mcu?: string, signal?: string, fn?: string, note?: string]
type QspiRows = Record<"D26" | "D27" | "D28" | "D29" | "D30" | "D31", [signal: string, fn?: string, note?: string]>

type Nucleo144 = {
  id: string
  name: string
  chip: ChipProfile
  card: Pick<BoardCard, "mhz" | "memory">
  qspi: QspiRows
  contacts?: Record<string, Partial<Pick<BoardPin, "label" | "signal" | "fn" | "note">>>
  records: Datasheet
}

const CN8_OUTER: Row[] = [
  [1, "NC"],
  [3, "IOREF", undefined, "IOREF", "3.3V ref"],
  [5, "RESET", "NRST", "RESET"],
  [7, "+3V3", undefined, "+3V3", "3.3V in/out"],
  [9, "+5V", undefined, "+5V", "5V out"],
  [11, "GND"],
  [13, "GND"],
  [15, "VIN", undefined, "VIN", "Power in"],
]
const CN8_INNER: Row[] = [
  [2, "D43", "PC8", "SDMMC_D0", "SDMMC/I2S_A"],
  [4, "D44", "PC9", "SDMMC_D1/I2S_A_CKIN", "SDMMC/I2S_A"],
  [6, "D45", "PC10", "SDMMC_D2", "SDMMC/I2S_A"],
  [8, "D46", "PC11", "SDMMC_D3", "SDMMC/I2S_A"],
  [10, "D47", "PC12", "SDMMC_CK", "SDMMC/I2S_A"],
  [12, "D48", "PD2", "SDMMC_CMD", "SDMMC/I2S_A"],
  [14, "D49", "PG2", "I/O"],
  [16, "D50", "PG3", "I/O"],
]
const CN9_OUTER: Row[] = [
  [1, "A0", "PA3", "ADC", "ADC123_IN3"],
  [3, "A1", "PC0", "ADC", "ADC123_IN10"],
  [5, "A2", "PC3", "ADC", "ADC123_IN13"],
  [7, "A3", "PF3", "ADC", "ADC3_IN9"],
  [9, "A4", "PF5", "ADC", "ADC3_IN15", "PB9 (I2C1_SDA) via solder bridge"],
  [11, "A5", "PF10", "ADC", "ADC3_IN8", "PB8 (I2C1_SCL) via solder bridge"],
  [13, "D72", undefined, undefined, undefined, "Open as shipped: SB11 joins it to PA1"],
  [15, "D71", "PA7", "I/O", undefined, "Shared with D11 and Ethernet RMII_DV (JP6)"],
  [17, "D70", "PF2", "I2C_B_SMBA", "I2C2"],
  [19, "D69", "PF1", "I2C_B_SCL", "I2C2"],
  [21, "D68", "PF0", "I2C_B_SDA", "I2C2"],
  [23, "GND"],
  [25, "D67", "PD0", "CAN_RX", "CAN1"],
  [27, "D66", "PD1", "CAN_TX", "CAN1"],
  [29, "D65", "PG0", "I/O"],
]
const CN9_INNER: Row[] = [
  [2, "D51", "PD7", "USART_B_SCLK", "USART2"],
  [4, "D52", "PD6", "USART_B_RX", "USART2"],
  [6, "D53", "PD5", "USART_B_TX", "USART2"],
  [8, "D54", "PD4", "USART_B_RTS", "USART2"],
  [10, "D55", "PD3", "USART_B_CTS", "USART2"],
  [12, "GND"],
  [14, "D56", "PE2", "SAI_A_MCLK", "SAI1_A", "Shared with D31"],
  [16, "D57", "PE4", "SAI_A_FS", "SAI1_A"],
  [18, "D58", "PE5", "SAI_A_SCK", "SAI1_A"],
  [20, "D59", "PE6", "SAI_A_SD", "SAI1_A"],
  [22, "D60", "PE3", "SAI_B_SD", "SAI1_B"],
  [24, "D61", "PF8", "SAI_B_SCK", "SAI1_B"],
  [26, "D62", "PF7", "SAI_B_MCLK", "SAI1_B"],
  [28, "D63", "PF9", "SAI_B_FS", "SAI1_B"],
  [30, "D64", "PG1", "I/O"],
]
const CN7_INNER: Row[] = [
  [1, "D16", "PC6", "I2S_A_MCK", "I2S2"],
  [3, "D17", "PB15", "I2S_A_SD", "I2S2"],
  [5, "D18", "PB13", "I2S_A_CK", "I2S2", "Shared with Ethernet RMII_TXD1 (JP7)"],
  [7, "D19", "PB12", "I2S_A_WS", "I2S2"],
  [9, "D20", "PA15", "I2S_B_WS", "I2S3/SPI3"],
  [11, "D21", "PC7", "I2S_B_MCK", "I2S3/SPI3"],
  [13, "D22", "PB5", "I2S_B_SD/SPI_B_MOSI", "I2S3/SPI3"],
  [15, "D23", "PB3", "I2S_B_CK/SPI_B_SCK", "I2S3/SPI3"],
  [17, "D24", "PA4", "SPI_B_NSS", "I2S3/SPI3"],
  [19, "D25", "PB4", "SPI_B_MISO", "I2S3/SPI3"],
]
const CN7_OUTER: Row[] = [
  [2, "D15", "PB8", "I2C_A_SCL", "I2C1_SCL"],
  [4, "D14", "PB9", "I2C_A_SDA", "I2C1_SDA"],
  [6, "AREF", undefined, "AREF", "AVDD"],
  [8, "GND"],
  [10, "D13", "PA5", "SPI_A_SCK", "SPI1_SCK"],
  [12, "D12", "PA6", "SPI_A_MISO", "SPI1_MISO"],
  [14, "D11", "PA7", "SPI_A_MOSI/TIM_E_PWM1", "SPI1_MOSI/TIM14_CH1", "PB5 via solder bridge"],
  [16, "D10", "PD14", "SPI_A_CS/TIM_B_PWM3", "SPI1_CS/TIM4_CH3"],
  [18, "D9", "PD15", "TIMER_B_PWM2", "TIM4_CH4"],
  [20, "D8", "PF12", "I/O"],
]
const cn10Inner = (qspi: QspiRows): Row[] => [
  [1, "AVDD", undefined, "AVDD", "Analog VDD"],
  [3, "AGND", undefined, "AGND", "Analog GND"],
  [5, "GND"],
  [7, "A6", "PB1", "ADC_A_IN", "ADC12_IN9"],
  [9, "A7", "PC2", "ADC_B_IN", "ADC123_IN12"],
  [11, "A8", "PF4", "ADC_C_IN", "ADC3_IN14"],
  [13, "D26", "PB6", ...qspi.D26],
  [15, "D27", "PB2", ...qspi.D27],
  [17, "GND"],
  [19, "D28", "PD13", ...qspi.D28],
  [21, "D29", "PD12", ...qspi.D29],
  [23, "D30", "PD11", ...qspi.D30],
  [25, "D31", "PE2", ...qspi.D31],
  [27, "GND"],
  [29, "D32", "PA0", "TIMER_C_PWM1", "TIM2_CH1"],
  [31, "D33", "PB0", "TIMER_D_PWM1", "TIM3_CH3", "Also LD1 (green) via SB120"],
  [33, "D34", "PE0", "TIMER_B_ETR", "TIM4_ETR"],
]
const CN10_OUTER: Row[] = [
  [2, "D7", "PF13", "I/O"],
  [4, "D6", "PE9", "TIMER_A_PWM1", "TIM1_CH1"],
  [6, "D5", "PE11", "TIMER_A_PWM2", "TIM1_CH2"],
  [8, "D4", "PF14", "I/O"],
  [10, "D3", "PE13", "TIMER_A_PWM3", "TIM1_CH3"],
  [12, "D2", "PF15", "I/O"],
  [14, "D1", "PG14", "USART_A_TX", "USART6_TX"],
  [16, "D0", "PG9", "USART_A_RX", "USART6_RX"],
  [18, "D42", "PE8", "TIMER_A_PWM1N", "TIM1_CH1N"],
  [20, "D41", "PE7", "TIMER_A_ETR", "TIM1_ETR"],
  [22, "GND"],
  [24, "D40", "PE10", "TIMER_A_PWM2N", "TIM1_CH2N"],
  [26, "D39", "PE12", "TIMER_A_PWM3N", "TIM1_CH3N"],
  [28, "D38", "PE14", "I/O"],
  [30, "D37", "PE15", "TIMER_A_BKIN1", "TIM1_BKIN1"],
  [32, "D36", "PB10", "TIMER_C_PWM2", "TIM2_CH3"],
  [34, "D35", "PB11", "TIMER_C_PWM3", "TIM2_CH4"],
]

function kindOf(label: string): PinKind {
  if (label === "GND" || label === "AGND") return "gnd"
  if (/^(\+3V3|\+5V|VIN|IOREF|AVDD|AREF)$/.test(label)) return "power"
  if (/^A\d+$/.test(label)) return "analog"
  if (label === "NC") return "nc"
  return "digital"
}

function header(connector: string, side: Side, outer: Row[], inner: Row[]): BoardPin[] {
  const column = (rows: Row[], labelAt: Side): BoardPin[] => rows.map(([pin, label, mcu, signal, fn, note]) => ({
    id: `${connector}-${pin}`,
    label,
    side,
    labelAt,
    kind: kindOf(label),
    mcu,
    signal,
    fn,
    connector,
    connectorPin: pin,
    note,
    printed: true,
  }))
  return [...column(outer, side), ...column(inner, side === "left" ? "right" : "left")]
}

const boardPins = (qspi: QspiRows): BoardPin[] => [
  { id: "VCP-TX", label: "TX", side: "top", labelAt: "left", kind: "digital", mcu: "PD8", signal: "STLK_RX", fn: "USART3_TX", note: "Target → host: what the board sends to the PC over the ST-LINK's USB (it shows as a port in the Computer panel). A terminal's RX here is the PC listening", hostSerial: "in", printed: true },
  { id: "VCP-RX", label: "RX", side: "top", labelAt: "right", kind: "digital", mcu: "PD9", signal: "STLK_TX", fn: "USART3_RX", note: "Host → target: the ST-LINK's TX, idling high while CN1's USB powers it — what the PC sends. A terminal's TX here is the PC typing over USB", hostSerial: "out", hostDriver: "$stlinktx", hostChip: "ST-LINK", printed: true },
  ...header("CN8", "left", CN8_OUTER, CN8_INNER),
  ...header("CN9", "left", CN9_OUTER, CN9_INNER),
  ...header("CN7", "right", CN7_OUTER, CN7_INNER),
  ...header("CN10", "right", CN10_OUTER, cn10Inner(qspi)),
]

const link = (id: string, joins: string, shipped = true): BoardPart => ({ type: "switch", id, label: `${id}: ${joins} (${shipped ? "closed" : "open"} as shipped)`, initial: shipped ? { on: true } : undefined })

const parts: BoardPart[] = [
  { type: "led", id: "LD1", label: "LD1", color: "#22c55e", pin: "CN10-31", mcu: "PB0", printed: true },
  { type: "led", id: "LD2", label: "LD2", color: "#3b82f6", mcu: "PB7", printed: true },
  { type: "led", id: "LD3", label: "LD3", color: "#ef4444", mcu: "PB14", printed: true },
  { type: "button", id: "B1", label: "USER", mcu: "PC13", printed: true },
  { type: "button", id: "RESET", label: "RESET", mcu: "NRST", printed: true },
  { type: "usb", id: "USB", label: "CN1 USB", side: "top", connector: "micro-b", mouth: 1.09, initial: { on: true } },
  { type: "usb", id: "CN13", label: "CN13 OTG", side: "bottom", connector: "micro-ab", mouth: 1.09, initial: { on: false } },
  { type: "ethernet", id: "CN14", label: "CN14 Ethernet", side: "bottom", connector: "Shielded" },
  { type: "led", id: "LD6", label: "LD6 PWR", color: "#22c55e", printed: true },
  { type: "led", id: "LD7", label: "LD7", color: "#ef4444", printed: true },
  { type: "led", id: "LD8", label: "LD8", color: "#22c55e", printed: true },
  link("JP3-E5V", "+5V from E5V (CN11)", false),
  link("JP3-U5V", "+5V from U5V, the USB of CN1"),
  link("JP3-VIN", "+5V from VIN, through U5", false),
  link("SB2", "+3V3 ↔ +3V3_PER, the supply of the Ethernet PHY, LD7 and LD8"),
  link("SB3", "the 3.3 V regulator's output ↔ +3V3"),
  link("SB5", "PD8 (USART3_TX) ↔ the ST-LINK's RX"),
  link("SB6", "PD9 (USART3_RX) ↔ the ST-LINK's TX"),
  link("SB10", "PF10 ↔ D28", false),
  link("SB11", "PA1 ↔ D72", false),
  link("SB12", "VDD ↔ AVDD and VREF+"),
  link("SB14", "PF5 ↔ D29", false),
  link("SB15", "PF3 ↔ D30", false),
]

const V5 = "CN8-9"
const V3V3 = "CN8-7"
const V3V3_PER = "$3v3per"
const AVDD = "CN10-1"
const NRST = "CN8-5"
const OTG_VBUS = "$otgvbus"

const STMPS2151 = { ron: 0.09, ilimit: 0.8, enOn: 2.0, enOff: 0.8 }
const T2_BETA = 200

function circuit(chip: ChipProfile, pins: BoardPin[]): ModelElement[] {
  const byMcu = new Map<string, string[]>()
  for (const p of pins) if (p.mcu && p.mcu !== "NRST" && !p.hostSerial) byMcu.set(p.mcu, [...(byMcu.get(p.mcu) ?? []), p.id])

  const gndPins = pins.filter((p) => p.kind === "gnd").map((p) => p.id)
  const GND = gndPins[0]
  const stLinkSupply = { kind: "REG", out: "$stlk", gnd: GND, value: 3.3, dropout: 0.3, imax: 0.1 } as const
  const nodeOf = (mcu: string) => byMcu.get(mcu)![0]

  const led = (source: string, part: string, color: keyof typeof LED_COLORS, label: string, value: number): ModelElement[] => [
    { kind: "R", a: source, b: `$${part}k`, value, label },
    { kind: "D", anode: `$${part}k`, cathode: GND, vf: LED_COLORS[color].vf, part },
  ]

  return [
    { kind: "SHORT", nodes: gndPins },
    { kind: "GND", node: GND },
    { kind: "V", plus: "$usb", minus: GND, value: 5 },
    { kind: "SW", a: "$usb", b: "$usbsw", part: "USB", closed: "on" },
    { kind: "REG", in: "$usbsw", out: "$u5v", gnd: GND, value: 5, dropout: 0, imax: 0.5 },
    { kind: "REG", in: "CN8-15", out: "$vin5v", gnd: GND, value: 5, dropout: 1.1, imax: 0.8 },
    { kind: "SW", a: "$e5v", b: "$5v", part: "JP3-E5V", closed: "on" },
    { kind: "SW", a: "$u5v", b: "$5v", part: "JP3-U5V", closed: "on" },
    { kind: "SW", a: "$vin5v", b: "$5v", part: "JP3-VIN", closed: "on" },
    { kind: "R", a: "$5v", b: V5, value: 0.02 },
    { kind: "REG", in: "$5v", out: "$u6out", gnd: GND, value: 3.3, dropout: 0.2, imax: 0.65 },
    { kind: "SW", a: "$u6out", b: "$3v3", part: "SB3", closed: "on", ron: 0 },
    { kind: "R", a: "$3v3", b: V3V3, value: 0.02 },
    { kind: "SHORT", nodes: [V3V3, "CN8-3"] },
    { kind: "SHORT", nodes: [AVDD, "CN7-6"] },
    { kind: "SW", a: V3V3, b: AVDD, part: "SB12", closed: "on" },
    { kind: "SW", a: V3V3, b: V3V3_PER, part: "SB2", closed: "on" },
    { kind: "SW", a: "$PD8", b: "VCP-TX", part: "SB5", closed: "on" },
    { kind: "SW", a: "$PD9", b: "VCP-RX", part: "SB6", closed: "on" },
    { kind: "SW", a: nodeOf("PF10"), b: nodeOf("PD13"), part: "SB10", closed: "on" },
    { kind: "SW", a: "$PA1", b: "CN9-13", part: "SB11", closed: "on" },
    { kind: "SW", a: nodeOf("PF5"), b: nodeOf("PD12"), part: "SB14", closed: "on" },
    { kind: "SW", a: nodeOf("PF3"), b: nodeOf("PD11"), part: "SB15", closed: "on" },
    { ...stLinkSupply, in: "$usbsw", label: "D5 to U3" },
    { ...stLinkSupply, in: "$vin5v", label: "D4 to U3" },
    { ...stLinkSupply, in: "$e5v", label: "D3 to U3" },
    { kind: "GPIO", node: "$stlinktx", vddNode: "$stlk", drive: { ohms: 40 } },
    { kind: "R", a: "$stlinktx", b: "VCP-RX", value: 1 },
    { kind: "R", a: "$stlk", b: "VCP-TX", value: 40e3 },
    { kind: "SW", a: NRST, b: GND, part: "RESET", closed: "pressed" },
    { kind: "SW", a: "$b1", b: V3V3, part: "B1", closed: "pressed" },
    { kind: "R", a: "$b1", b: GND, value: 220e3, label: "R58" },
    { kind: "R", a: "$b1", b: "$PC13", value: 330, label: "R59" },

    ...led(nodeOf("PB0"), "LD1", "green", "R32", 510),
    ...led("$PB7", "LD2", "blue", "R31", 680),
    ...led("$PB14", "LD3", "red", "R30", 1e3),
    ...led("$5v", "LD6", "green", "R29", 1e3),

    { kind: "V", plus: "$otghost", minus: GND, value: 5 },
    { kind: "SW", a: "$otghost", b: OTG_VBUS, part: "CN13", closed: "on" },
    { kind: "C", a: OTG_VBUS, b: GND, value: 4.7e-6, hidden: true, label: "C54" },
    { kind: "REG", in: "$5v", out: OTG_VBUS, gnd: GND, value: 6, dropout: 0, rdrop: STMPS2151.ron, imax: STMPS2151.ilimit, en: "$PG6", enOn: STMPS2151.enOn, enOff: STMPS2151.enOff, label: "U12 STMPS2151" },
    { kind: "R", a: "$PG6", b: GND, value: 10e3, label: "R72" },
    { kind: "R", a: V3V3_PER, b: "$PG7", value: 47e3, label: "R71" },
    { kind: "R", a: V3V3_PER, b: "$ld7a", value: 620, label: "R61" },
    { kind: "D", anode: "$ld7a", cathode: "$PG7", vf: LED_COLORS.red.vf, part: "LD7" },
    { kind: "R", a: OTG_VBUS, b: "$t2b", value: 47e3, label: "R68" },
    { kind: "R", a: "$t2b", b: GND, value: 22e3, label: "R69" },
    { kind: "Q", polarity: "npn", b: "$t2b", c: "$ld8k", e: GND, beta: T2_BETA },
    { kind: "R", a: V3V3_PER, b: "$ld8a", value: 330, label: "R64" },
    { kind: "D", anode: "$ld8a", cathode: "$ld8k", vf: LED_COLORS.green.vf, part: "LD8" },
    { kind: "R", a: OTG_VBUS, b: "$PA9", value: 10e3, label: "R35" },
    { kind: "SW", a: "$PA11", b: "$otgdm", part: "CN13", closed: "on" },
    { kind: "SW", a: "$PA12", b: "$otgdp", part: "CN13", closed: "on" },
    { kind: "R", a: "$otgdm", b: GND, value: 15e3, hidden: true, label: "PC's D− pull-down" },
    { kind: "R", a: "$otgdp", b: GND, value: 15e3, hidden: true, label: "PC's D+ pull-down" },
    ...[...byMcu.values()].filter((ids) => ids.length > 1).map((ids): Element => ({ kind: "SHORT", nodes: ids })),
    ...mcuModel(chip, { vdd: "$3v3", gnd: GND, nrst: NRST, vref: AVDD, pads: ["$PD8", "$PD9", "$PA1", "$PB7", "$PB14", "$PC13", "$PA9", "$PA10", "$PA11", "$PA12", "$PG6", "$PG7", ...[...byMcu.values()].map((ids) => ids[0])] }),
  ]
}

export function nucleo144({ id, name, chip, card, qspi, contacts, records }: Nucleo144): ComponentDef {
  const pins = boardPins(qspi).map(pin => ({ ...pin, ...contacts?.[pin.id] }))
  const mcu = chip.id.toUpperCase()
  const core = chip.core.name
  const def = boardDef(layout, {
    id,
    name,
    board: { vendor: "STMicroelectronics", mcu, mhz: card.mhz, volts: 3.3, tags: ["ST-LINK"], photo: `${id}.webp`, core, memory: card.memory, onBoard: ["ST-LINK", "Ethernet", "USB OTG"], alias: "Nucleo-144", printed: "MB1137" },
    description: mcu,
    keywords: ["STM32", mcu, name.toUpperCase(), "Nucleo", "Nucleo-144", "MB1137", "ST-LINK", core.replace(/F$/, "")],
    nativeUsb: { part: "CN13" },
    ethernet: { part: "CN14", phySupply: { node: V3V3_PER, min: 3 }, pads: { refClk: "PA1", mdio: "PA2", mdc: "PC1", crsDv: "PA7", rxd0: "PC4", rxd1: "PC5", txEn: "PG11", txd0: "PG13", txd1: "PB13" } },
    category: "boards",
    icon: BoardIcon,
    prefix: "U",
    headers: {
      CN8: vertical(count(1, 15, 2), count(2, 16, 2)),
      CN9: vertical(count(1, 29, 2), count(2, 30, 2)),
      CN7: vertical(count(1, 19, 2), count(2, 20, 2)),
      CN10: vertical(count(1, 33, 2), count(2, 34, 2)),
    },
    soon: [
      "ST-LINK/V2-1 with SWD", "LD4 COM", "CN11 ST morpho", "CN12 ST morpho", "JP5 IDD", "SB4 to CN11", "SB7 to CN12", "SB8 to X3", "SB9 to X3", "SB13 Ethernet", "SB16 Ethernet", "SB17 Ethernet",
      "JP4 OTG", "JP6", "JP7",
    ],
    pins,
    parts,
    model: circuit(chip, pins),
    hideIdle: true,
    pinsAreSockets: true,
    chip: chip.id,
    mcuPower: V3V3,
    mcuVbat: V3V3,
    mcuReset: NRST,
    mcuVref: AVDD,
    mcuVdda: AVDD,
    mcuClocks: { hse: { hz: 8e6, kind: "clock", startup: 0 }, hsePower: "$stlk", lse: { hz: 32768, kind: "crystal", startup: 2 } },
    info: {
      "Virtual COM port": "USART3 on PD8/PD9",
      "USB OTG FS": "CN13, PA11/PA12, VBUS PA9",
      "Ethernet RMII": "RMII, UM1974 Table 11",
    },
  })
  def.datasheet = records
  return def
}
