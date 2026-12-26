import { boardOutline } from "./pcb-examples"
import { instrumentOutline } from "@/schematic/instrument-case"
import { keypadTail, membraneOutline, sheets } from "@/schematic/membrane"
import { cut, type PcbOpening } from "@/schematic/pcb"

export type ModuleProfile = { openings: PcbOpening[] } & ({ corner: number } | { outline: string })

const holes = (count: number, x: number, ys: number[], size = 1) =>
  ys.flatMap(y => Array.from({ length: count },(_,i) => cut("Plated bore",x+2.54*i,y,size)))

const corners = (width: number, height: number, inset: number, size: number) =>
  [inset,height-inset].flatMap(y => [inset,width-inset].map(x => cut("Unplated bore",x,y,size)))

const around = (width: number, height: number, inset: number, size: number) =>
  corners(width,height,inset,size).map(hole => ({ ...hole,kind: "Plated bore" as const }))

const fc22: ModuleProfile = { corner: 0, openings: corners(32,20,2.35,3) }
const waveshareGas: ModuleProfile = { corner: 0, openings: around(40,21,2.35,2) }
const gravityGas: ModuleProfile = { corner: 3, openings: around(36.4,26.6,3.3,3.5) }
/** The outline of Seeed's v1.4 board file: an ear with a hole on three sides, a round notch opposite each. Turned as the photos show it, an ear at the socket. */
const groveGas: ModuleProfile = {
  outline: "M2.72 1.925L9.22 1.925A.3 .3 0 0 1 9.52 2.225A2.419 2.419 0 0 0 14.32 2.225A.3 .3 0 0 1 14.62 1.925L29.72 1.925A.3 .3 0 0 0 30.02 1.625A1.924 1.924 0 0 1 33.82 1.625A.3 .3 0 0 0 34.12 1.925L41.12 1.925A.8 .8 0 0 1 41.92 2.725L41.92 9.225A.3 .3 0 0 1 41.62 9.525A2.419 2.419 0 0 0 41.62 14.325A.3 .3 0 0 1 41.92 14.625L41.92 21.125A.8 .8 0 0 1 41.12 21.925L34.12 21.925A.3 .3 0 0 0 33.82 22.225A1.924 1.924 0 0 1 30.02 22.225A.3 .3 0 0 0 29.72 21.925L14.62 21.925A.3 .3 0 0 1 14.32 21.625A2.419 2.419 0 0 0 9.52 21.625A.3 .3 0 0 1 9.22 21.925L2.72 21.925A.8 .8 0 0 1 1.92 21.125L1.92 14.025A.2 .2 0 0 0 1.72 13.825A1.91 1.91 0 0 1 1.72 10.025A.2 .2 0 0 0 1.92 9.825L1.92 2.725A.8 .8 0 0 1 2.72 1.925Z",
  openings: [[1.92,11.925],[31.92,1.925],[31.92,21.925]].map(([x,y]) => cut("Unplated bore",x,y,2.2)),
}

const ear = { width: 8, height: 8.625, crown: 1.53, radius: 6 }

function earedOutline(width: number, height: number) {
  const { width: w, height: h, crown, radius } = ear
  const [side, inner] = [h-crown, width-2*w]
  const arc = `a${radius} ${radius} 0 0 1 `
  return `M0 ${crown}${arc}${w} 0v${side}h${inner}v${-side}${arc}${w} 0v${height-2*crown}${arc}${-w} 0v${-side}h${-inner}v${side}${arc}${-w} 0Z`
}

function ring(radius: number, inside: number): ModuleProfile {
  const eighth = Array.from({ length: 8 },(_,i) => {
    const turn = (i+1)*Math.PI/4
    return `A${radius} ${radius} 0 0 1 ${radius+radius*Math.cos(turn)} ${radius+radius*Math.sin(turn)}`
  })
  return { outline: `M${2*radius} ${radius}${eighth.join("")}Z`,openings: [cut("Unplated bore",radius,radius,2*inside)] }
}

const matrixHoles = [
  ...[2.54,68.58].flatMap(x => [17.78,53.34].map(y => [x,y])),
  ...[26.67,44.45].flatMap(x => [8.89,35.56,62.23].map(y => [x,y])),
].map(([x,y]) => cut("Unplated bore",x,y,2.8))

const d1Outline = boardOutline("Arduino Uno",71.68,53.4,18)
const mounts = (size: number, points: [number,number][]) => points.map(([x,y]) => cut("Mount",x,y,size))

export const moduleProfiles: Record<string, ModuleProfile> = {
  "nodemcu-devkit": { corner: 2, openings: mounts(2.921,[[6.096,3.556],[26.924,3.556],[6.096,47.244],[26.924,47.244]]) },
  "nodemcu-v3": { corner: 2, openings: mounts(3.3,[[6.879,4.848],[31.951,4.889],[6.865,56.862],[31.919,56.964]]) },
  "d1-mini": {
    outline: "M0 4A4 4 0 0 1 4 0H29.02A4 4 0 0 1 33.02 4V37.1A1 1 0 0 1 32.02 38.1H6.1A1 1 0 0 1 5.1 37.1V31.5A.8 .8 0 0 0 4.3 30.7L.9 30A1.1 1.1 0 0 1 0 28.9Z",
    openings: mounts(2.2,[[6.737,5.627],[26.287,33.736]]),
  },
  "d1-r1": { outline: d1Outline, openings: mounts(3.3,[[16.726,2.403],[68.905,18.147],[68.941,46.133],[16.506,51.38]]) },
  "d1-r2": {
    outline: d1Outline,
    openings: [
      ...mounts(3.3,[[16.617,2.366],[68.644,17.834],[68.77,45.934],[16.374,50.752]]),
      ...holes(10,20.32,[5.08],.92), ...holes(8,48.26,[5.08],.92),
      ...holes(8,30.48,[48.26],.92), ...holes(6,53.34,[48.26],.92),
    ],
  },
  "fc22-mq-2": fc22, "fc22-mq-3": fc22, "fc22-mq-9": fc22, "fc22-mq135": fc22,
  "waveshare-mq-2": waveshareGas, "waveshare-mq-3": waveshareGas, "waveshare-mq-5": waveshareGas, "waveshare-mq-7": waveshareGas, "waveshare-mq135": waveshareGas,
  "gravity-mq-2": gravityGas, "gravity-mq-3b": gravityGas, "gravity-mq-4": gravityGas, "gravity-mq-5": gravityGas, "gravity-mq-6": gravityGas, "gravity-mq-7b": gravityGas, "gravity-mq-8": gravityGas, "gravity-mq-9b": gravityGas,
  "grove-mq-2": groveGas, "grove-mq-3": groveGas, "grove-mq-5": groveGas, "grove-mq-9b": groveGas,
  "hc-sr04": { corner: .5, openings: corners(45,20,1.35,1.55) },
  "hc-sr04p": { corner: .5, openings: corners(45,20,1.35,1.55) },
  "jsn-sr04t": { corner: .5, openings: [...corners(42,29,2.55,2.6),...[15.75,26.25].map(x => cut("Plated bore",x,14.3,1.47))] },
  "keypad-4x4": { outline: membraneOutline(sheets["27899"].width,sheets["27899"].height,keypadTail), openings: [] },
  "logic-analyser-8ch": { outline: instrumentOutline(54.7,27.4), openings: [] },
  "ks0040": { outline: "M0 2.5L33.086 2.5A10 10 0 1 1 33.086 17.5L0 17.5Z", openings: [cut("Unplated bore",11.1,10,3)] },
  "ky-040": { corner: 0, openings: [4.35,21.1].map(x => cut("Plated bore",x,16.55,3.2)) },
  "lcd-1602": { corner: 0, openings: around(80,37.6,2.5,2.5) },
  "lcd-1602-i2c": { corner: 0, openings: around(86,36,2.5,2.5) },
  "oled-ssd1306-i2c": { corner: 0, openings: [...around(27,28.4,1.8,2.2),cut("Edge slot",13.5,28.4,2.6,{ length: 14 })] },
  "oled-ssd1306-i2c-32": { corner: 0, openings: [] },
  "oled-ssd1306-spi": { corner: 0, openings: [...around(27.2,28.4,1.9,2.2),cut("Edge slot",13.6,28.4,3.8,{ length: 14.4 })] },
  "lcd7-f": {
    outline: earedOutline(164.9,124.27),
    openings: [4.655,119.615].flatMap(y => [4,160.9].map(x => cut("Unplated bore",x,y,3.9))),
  },
  "led-matrix-8x8": { corner: 0, openings: matrixHoles },
  "led-ring-12": ring(19.7,11.685),
  "led-ring-16": ring(22.225,15.875),
  "led-ring-24": ring(32.766,26.16),
  "led-stick-8": { corner: 0, openings: [19.05,44.45].map(x => cut("Plated bore",x,2.032,2.2)) },
  "lx-lcbst": { corner: 0, openings: [0,30.48].map(x => cut("Edge slot",x,22.9,2.2,{ length: 2.2 })) },
  "parallax-ping": { corner: .5, openings: [cut("Plated bore",2.65,19.4,3.28),cut("Plated bore",43.35,2.6,3.28)] },
  "rcwl-1601": { corner: .5, openings: corners(42,18,1.25,1.55) },
  "us-100": { corner: .5, openings: [cut("Unplated bore",1.35,18.65,1.8),cut("Unplated bore",46.65,1.35,1.8)] },
  "usb-i2c-spi-ch341a": { corner: 0, openings: holes(10,12.43,[1.4,24.27]) },
  "usb-uart-ch340g": { corner: 0, openings: [] },
  "usb-uart-cp2102": { corner: 0, openings: holes(4,12.5,[1.4,14.1]) },
  "usb-uart-ft232rl": { corner: 0, openings: holes(9,7.14,[1.38,16.62]) },
}
