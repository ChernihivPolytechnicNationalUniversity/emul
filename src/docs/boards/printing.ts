import { unoPrint } from "@/components/field/uno-print"
import { boardText } from "@/schematic/board-print"
import { MARK } from "@/schematic/components/netduino-plus-2-art"
import { boardLogos } from "@/components/field/board-logos"
import type { SilkMark } from "@/schematic/silkscreen"
import type { BoardLayout } from "./model"

function logo(id: keyof typeof boardLogos, x: number, y: number, scale = 1, angle = 0): SilkMark {
  return { role: "logo", x, y, ...boardLogos[id], scale, angle }
}

function text(value: string, x: number, y: number, size: number, angle = 0) {
  return boardText({ x, y, angle, scale: 1 },value,size,false)
}

const printing: Record<string, SilkMark[]> = {
  "arduino-uno": [
    { ...unoPrint.Arduino, x: 46, y: 19 },
    { ...unoPrint["Uno R3"], x: 46, y: 27.25 },
    { ...unoPrint.Digital, x: 42.3, y: 10.72 },
    { ...unoPrint["Power and analog"], x: 49.8, y: 54.8 },
    { ...unoPrint["Single ground"], x: 30.48, y: 6.55 },
    { ...unoPrint["Shared ground"], x: 41.91, y: 59.49 },
  ],
  "arduino-nano": [],
  "weact-blackpill-f411": [],
  "stm32f4-discovery": [
    text("MB997A",68.4,11,1.9),
    logo("esd",68.4,17.6,.06),
    logo("st",68.4,24.6,.094),
  ],
  "nucleo-f429zi": [
    logo("esd",82.38,13,.068),
    logo("nucleo",28.18,105.5),
    text("Nucleo",28.18,110.3,2.35),
    logo("st",65.78,113.5,.114),
  ],
  "olimex-stm32-h405": [
    logo("crossedBin",23.25,19.55),
    logo("esdOutline",41.65,19.22,.91),
    logo("leadFree",23.3,35.9),
    text("WWW.OLIMEX.COM",10.5,54,1.6),
  ],
  "netduino-plus-2": [
    { role: "legend", x: 57.2, y: 22.7, texts: MARK.lines.map(line => ({
      text: line.text, x: line.x-MARK.centre.x, y: line.y-MARK.centre.y, size: 3.22, anchor: "start",
    })) },
  ],
  "open746i-c": [
    logo("wave",120.4,35),
    text("WaveShare",140.2,36,4.4),
    text("Open7XXI-C",40.64,116.14,5.8),
    text("Cortex-M7",108.7,121.5,4),
  ],
}

export function printingFor(layout: BoardLayout): SilkMark[] {
  return printing[layout.models[0]] ?? []
}

export function corePrinting(): SilkMark[] {
  return [
    logo("wave",39.5,16.7,.58,90),
    text("WaveShare",44.4,17.8,1.8,90),
    logo("st",41.5,53,.087,90),
    text("Core7XXI",14.3,51.9,3.6,-90),
  ]
}
