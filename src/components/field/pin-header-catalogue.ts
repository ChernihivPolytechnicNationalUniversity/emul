import { arduinoNano } from "@/schematic/components/arduino-nano"
import { arduinoUno } from "@/schematic/components/arduino-uno"
import { CH341A } from "@/schematic/components/ch341a"
import { keypad4x4 } from "@/schematic/components/keypad"
import { lcd1602 } from "@/schematic/components/lcd1602"
import { LOGIC_ANALYSER } from "@/schematic/components/logic-analyser"
import { netduinoPlus2 } from "@/schematic/components/netduino-plus-2"
import { SILK } from "@/schematic/components/netduino-plus-2-art"
import { nucleoF429zi } from "@/schematic/components/nucleo-f429zi"
import { olimexStm32H405 } from "@/schematic/components/olimex-stm32-h405"
import { open746ic } from "@/schematic/components/open746i-c"
import { stm32f4Discovery } from "@/schematic/components/stm32f4-discovery"
import { weactBlackpillF411 } from "@/schematic/components/weact-blackpill"
import { headerGrid, type Header, type HeaderPin, type HeaderTable } from "@/schematic/pin-header"
import type { ComponentDef, PinDef } from "@/schematic/types"

export type HeaderExample = Header & { board: string; source: string; ref: string }
type Legend = Pick<Header, "name" | "rowNames" | "rowNamesAt" | "rowNamesAcross" | "layout" | "span" | "table" | "placement" | "labelSide">

function pairedTable(ref: string, side: HeaderTable["side"], shared: readonly number[], labels: Record<number,string> = {}): HeaderTable {
  const id = (n: number) => ref + "-" + n
  const print: Record<number,string> = { 1: "3.3V", 2: "3.3V", ...labels }
  const merge = shared.map(n => {
    if (print[n]) print[n+1] = print[n]
    return [id(n),id(n+1)]
  })
  return { side, merge, labels: Object.fromEntries(Object.entries(print).map(([n,text]) => [id(Number(n)),text])) }
}

const openLegends: Record<string, string | Legend> = {
  P1: { name: "SPI", layout: "shared", rowNames: ["SPI2", "SPI1"] },
  P2: "USART3", P3: "QUADSPI",
  P4: { name: "I2C", layout: "shared", rowNames: ["I2C1", "I2C4"] },
  P5: { name: "I2S", layout: "individual", rowNames: ["I2S3", "I2S2"], rowNamesAt: "Start",
    table: pairedTable("P5","Left",[1,3,9,11,13,15],{ 9: "I2S_CLK", 11: "I2S_WS", 13: "I2S_SD", 15: "I2S_MCK" }) },
  P6: "SDMMC", P7: "CAN1", P8: "CAN2",
  P9: { name: "SAI1", layout: "individual", rowNames: ["SAI1_A","SAI1_B"],
    table: pairedTable("P9","Left",[1,3,9,11,13,15],{ 9: "SAI1_SCK", 11: "SAI1_FS", 13: "SAI1_SD", 15: "SAI1_MCLK" }) },
  P10: { name: "ULPI", layout: "individual",
    table: { ...pairedTable("P10","Right",[1,3],{ 5: "DATA7", 7: "DATA6", 9: "DATA5", 11: "DATA4", 12: "CLK\nOUT",
      13: "DATA3", 15: "DATA2", 17: "DATA1", 19: "DATA0" }), dividers: [["P10-18","P10-16"]] } },
  P11: { name: "ETH", layout: "individual", rowNames: ["1","2"], rowNamesAt: "Start", rowNamesAcross: true,
    table: pairedTable("P11","Left",[1,3],{ 7: "REF\nCLK", 8: "CRS" }) },
  P12: { name: "8BIT FMC", layout: "individual",
    table: pairedTable("P12","Right",[1,3],{ 6: "CE", 8: "RE", 10: "WE", 12: "R/B", 14: "A17", 16: "A16" }) },
  P13: { name: "DCMI", layout: "individual", table: { side: "Right", labels: { "P13-1": "3.3V" } } },
  P18: "P18", P19: "P19", P20: "P20", P21: "P21", P22: "P22", P23: "P23", P24: "P24",
  CN1: "DIGITAL", CN2: { name: "POWER", layout: "individual", span: [4,8] }, CN3: "AIN", CN4: "DIGITAL", CN5: "ICSP",
}

const netduinoRows = {
  J2: ["D7","D6","D5","D4","D3","D2","D1","D0"],
  J4: ["SCL","SDA","AREF","GND1","D13","D12","D11","D10","D9","D8"],
  J5: ["A0","A1","A2","A3","A4","A5"],
  J6: ["NC","IOREF","RESET","3V3","5V","GND2","GND3","VIN"],
}

function netduinoStrip(ref: keyof typeof netduinoRows, labels: readonly string[], depths: number[], caption: string, captionOffset = 0): HeaderExample {
  const ids = netduinoRows[ref]
  const pins = netduinoPlus2.pins.filter(p => ids.includes(p.id))
  const side = ref === "J4" || ref === "J2" ? "Left" : "Right"
  return {
    ...example(netduinoPlus2,ref,ref,pins), caption, captionOffset, placement:"Side", labelSide:side,
    table:{ side,frame:"Grid",depths,labels:Object.fromEntries(ids.map((id,i) => [id,labels[i] || null])) },
  }
}

function example(def: ComponentDef, ref: string, legend: string | Legend, pins: PinDef[]): HeaderExample {
  const { rows, ...geometry } = headerGrid(pins)
  return {
    board: def.id, source: def.name, ref, ...geometry, pitchMm: def.board ? 2.54 : undefined,
    ...typeof legend === "string" ? { name: legend, layout: "individual" as const } : legend,
    rows: rows.map(row => row.map(pin => {
      if (def === open746ic && (ref === "P4" || ref === "P6" || ref === "CN2") && pin.label === "3V3") return { ...pin, label: "3.3V" }
      if (pin.label) return pin
      if (pin.kind === "nc") return { ...pin, label: "NC" }
      const rail = def === open746ic && ["P22", "P23", "P24"].includes(ref) && row.find(p => p.label)
      if (!rail) throw new Error(def.id + " missing legend for " + pin.id)
      return { ...pin, label: rail.label }
    })),
  }
}

function headers(def: ComponentDef, groups: Record<string, string | Legend>) {
  return Object.entries(groups).map(([ref, legend]) => example(def, ref, legend, def.pins.filter(p => p.connector === ref)))
}

export const boardHeaders = [
  ...headers(arduinoUno, {
    POWER: { name: "POWER", layout: "individual", table: { side: "Right", frame: "Open", merge: [["POWER-6","POWER-7"]] } },
    AD: { name: "ANALOG IN", layout: "individual", table: { side: "Right", frame: "Open" } },
    IOH: "DIGITAL", IOL: "DIGITAL", ICSP: "ICSP",
  }),
  ...headers(arduinoNano, { J1: "J1", J2: "J2", J4: "ICSP" }),
  ...headers(weactBlackpillF411, { P1: "P1", P2: "P2", P3: "SWD" }),
  ...headers(stm32f4Discovery, { P1: "P1", P2: "P2" }),
  ...headers(nucleoF429zi, { CN7: "CN7", CN8: "CN8", CN9: "CN9", CN10: "CN10" }),
  ...headers(olimexStm32H405, {
    JTAG: { name:"JTAG", layout:"individual", labelSide:"Left", placement:"Side" },
    EXT1: { name: "EXT1", layout: "individual", table: { side: "Right" } },
    EXT2: { name: "EXT2", layout: "individual", table: { side: "Left", labels: { "EXT2-23": "+5V\nUSB" } } },
  }),
  netduinoStrip("J2",SILK.low,Array(8).fill(1.2),"Digital I/O",-4.15),
  netduinoStrip("J4",SILK.high,[1.2,1.2,1.2,1.65,1.2,1.2,1.2,1.2,1.2,1.2],""),
  netduinoStrip("J5",SILK.analog,Array(6).fill(1.1),"Analog In"),
  netduinoStrip("J6",SILK.power,[2.75,2.75,2.75,1.65,1.65,1.65,1.65,1.65],"Power",1.5),
  ...headers(open746ic, openLegends),
]

export const moduleHeaders = [
  ...headers(LOGIC_ANALYSER, { "2×5 header": "INPUT" }),
  ...headers(CH341A, { "2×8 header": "CH341A" }),
  ...headers(keypad4x4, { "8-pin header": "KEYPAD" }),
  ...headers(lcd1602, { "16-pin header": "LCD" }),
]

export const headerExample = (board: ComponentDef, ref: string) => boardHeaders.find(h => h.board === board.id && h.ref === ref)!

const strips = ["P23", "P24", "P22"].map(ref => headerExample(open746ic, ref).rows[0]
  .map(pin => pin.label === "3V3" ? { ...pin, label: "3.3V" } : pin))

export const powerBanks: HeaderExample = {
  board: open746ic.id, source: open746ic.name, ref: "P22–P24", name: "POWER",
  layout: "strips", orientation: "Horizontal", rowNames: strips.map(row => row[0].label), rows: strips, pitchMm: 2.54,
}

const channels = Array.from({ length: 8 }, (_, i) => String(i))
export const servoBank: HeaderExample = {
  board: "edison-pwm", source: "SparkFun Edison PWM Block", ref: "JP1–JP8", name: "PWM", orientation: "Vertical",
  layout: "shared", separate: true, pitchMm: 2.54, rowNames: channels.map((_,i) => "JP" + (i+1)),
  rows: channels.map((channel,i) => (["digital", "power", "gnd"] as const).map((kind,j) => ({
    id: "JP" + (i+1) + "-" + (3-j), connectorPin: 3-j, kind, label: ["SIG", "VCC", "GND"][j],
    signal: ["CH" + channel, "VCC", "GND"][j],
  }))),
}

export const oneWire: HeaderExample = {
  board: "ds2482s-800", source: "Adafruit DS2482S-800", ref: "JP2", name: "1-Wire", orientation: "Horizontal",
  layout: "matrix", rowNames: ["VCC","OW","GND"], positions: channels, pitchMm: 2.54,
  rows: (["power", "digital", "gnd"] as const).map((kind, i) => channels.map((channel,j) => {
    const connectorPin = 3*j + i + 1
    return { id: "JP2-" + connectorPin, connectorPin, kind, label: ["VCC", "OW" + channel, "GND"][i] }
  })),
}

export const cortexDebug: HeaderExample = {
  board: "cortex-debug", source: "Cortex Debug", ref: "10 positions", name: "SWD", orientation: "Vertical",
  layout: "individual", pitchMm: 1.27,
  rows: [["VTref", "GND", "GND", "KEY", "GNDDetect"], ["SWDIO", "SWCLK", "SWO", "NC", "nRESET"]].map((row,i) =>
    row.map((label,j): HeaderPin => {
      const connectorPin = j*2+i+1
      const kind = label === "KEY" ? "key" : label === "VTref" ? "power" : label === "NC" ? "nc" : label.startsWith("GND") ? "gnd" : "digital"
      return { id: "SWD-" + connectorPin, connectorPin, label, kind }
    })),
}

const ports = ["UART1", "UART2", "UART3", "UART4"]

export const xmega: Header = {
  name: "U5/U6", orientation: "Horizontal", layout: "individual", separate: true,
  rowNames: ["ODD","EVEN"], rowNamesAt: "Start",
  ranges: ["D","E","F"].map((port,i) => ({ side: "Right", name: "P" + port + "0–7", span: [4*i+1,4*i+4] })),
  rows: [1,0].map(i => Array.from({ length: 13 }, (_,j): HeaderPin => {
    const connectorPin = 13-j
    const label = j === 12 ? "GND" : "P" + "DEF"[Math.floor(j/4)] + (j%4*2+i)
    return { id: "U" + (5+i) + "-" + connectorPin, connectorPin, label, kind: j === 12 ? "gnd" : "digital" }
  })),
}
export const uartBank: HeaderExample = {
  board: "uart", source: "Layout example", ref: "4×5", name: "UART", orientation: "Vertical",
  layout: "shared", rowNames: ports,
  rows: ports.map(port => ["TX","RX","RTS","CTS","GND"].map((label): HeaderPin => ({
    id: port + "-" + label, kind: label === "GND" ? "gnd" : "digital", label,
    signal: label === "GND" ? "GND" : port + "_" + label,
  }))),
}
