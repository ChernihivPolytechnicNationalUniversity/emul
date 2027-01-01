import { nodemcu } from "@/schematic/components/nodemcu"
import { nodemcuV3 } from "@/schematic/components/nodemcu-v3"
import { d1Mini } from "@/schematic/components/d1-mini"
import { d1R1, d1R2 } from "@/schematic/components/wemos-d1"
import { pico2 } from "@/schematic/components/pico-2"
import { pico2W } from "@/schematic/components/pico-2-w"
import { m0sDock } from "@/schematic/components/m0s-dock"
import { arduinoNano } from "@/schematic/components/arduino-nano"
import { arduinoUno } from "@/schematic/components/arduino-uno"
import { CH341A } from "@/schematic/components/ch341a"
import { keypad4x4 } from "@/schematic/components/keypad"
import { lcd1602 } from "@/schematic/components/lcd1602"
import { LOGIC_ANALYSER } from "@/schematic/components/logic-analyser"
import { netduinoPlus2 } from "@/schematic/components/netduino-plus-2"
import { nucleoF429zi } from "@/schematic/components/nucleo-f429zi"
import { nucleoL476rg } from "@/schematic/components/nucleo-l476rg"
import { olimexStm32E407 } from "@/schematic/components/olimex-stm32-e407"
import { olimexStm32H405 } from "@/schematic/components/olimex-stm32-h405"
import { open746ic } from "@/schematic/components/open746i-c"
import { stm32f4Discovery } from "@/schematic/components/stm32f4-discovery"
import { weactBlackpillF411 } from "@/schematic/components/weact-blackpill"
import type { Header, HeaderPin } from "@/schematic/pin-header"
import type { ComponentDef } from "@/schematic/types"
import { boardHeader, headerOf, legends, powerRails, type HeaderExample } from "./headers"

export type { HeaderExample }

const boards = [arduinoUno, arduinoNano, weactBlackpillF411, stm32f4Discovery, nucleoF429zi, nucleoL476rg, olimexStm32H405, olimexStm32E407, netduinoPlus2, open746ic, nodemcu, nodemcuV3, d1Mini, d1R1, d1R2, pico2, pico2W, m0sDock]

export const headerExample = (board: ComponentDef, ref: string) => boardHeader(board,ref)!

export const boardHeaders = boards.flatMap(def => Object.keys(legends[def.id]).map(ref => headerExample(def,ref)))

export const moduleHeaders = [
  headerOf(LOGIC_ANALYSER,"2×5 header","INPUT"),
  headerOf(CH341A,"2×8 header","CH341A"),
  headerOf(keypad4x4,"8-pin header","KEYPAD"),
  headerOf(lcd1602,"16-pin header","LCD"),
]

export const powerBanks = headerExample(open746ic,powerRails.ref)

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
