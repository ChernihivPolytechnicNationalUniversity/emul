import { RASPBERRY_PI } from "./raspberry-logo"
import { BOUFFALO_LAB, SIPEED } from "./sipeed-logos"
import { ESPRESSIF, FCC_SYMBOL, WEMOS_D1, WI_FI } from "./radio-logos"
import { Artwork } from "@/schematic/pcb-art"
import { ST_LOGO_ASPECT, stLogo } from "@/schematic/st-logo"
import { ADAFRUIT_MARK, CENTRE_POSITIVE, crossedBin, DFROBOT_GAS, DFROBOT_HEAD, ESD_CUTS, ESD_PIECES, esdOutline, LEAD_FREE, leadFreeRoundel, JSN_MARK, NETDUINO, NUCLEO_LOGO, PARALLAX_MARK, PING_MARK, RCWL_MARK, REGISTERED, ST_CLOSED, ST_ROUNDED, TURN_ARROW, RESET_ARROW, USB_ARROW, FLASH_ARROW, WAVE_CLOUD, wMark } from "./logo-shapes"

function vector(draw: (art: Artwork) => void) {
  const art = new Artwork({ originX: 0, originY: 0, cellsPerMm: 1 })
  draw(art)
  return art.shapes().find(s => s.type === "art")!.d
}

function outlines(paths: number[][], x: number, y: number, scale = 1) {
  return vector(art => {
    for (const path of paths) art.polygon("mark", Array.from({ length: path.length/2 }, (_,i) => ({
      x: (path[i*2]-x)*scale, y: (path[i*2+1]-y)*scale,
    })))
  })
}

const st = vector(art => stLogo(art,{ x: 0, y: 0 },100))
const wave = vector(art => wMark(art,{ x: 0, y: 0 },1,0))
const nucleo = outlines(NUCLEO_LOGO,20.03,104.365)
const esd = outlines([...ESD_PIECES,...ESD_CUTS],.5,.433,100)
const leadFree = vector(art => leadFreeRoundel(art.shifted({ x: -LEAD_FREE.x, y: -LEAD_FREE.y })))

/** The two rings of the CE marking (Regulation (EC) 765/2008, annex II). */
const CE = "M-2.6 -10L-4 -10C-9.523 -10 -14 -5.523 -14 0C-14 5.523 -9.523 10 -4 10L-2.6 10L-2.6 7.1L-4 7.1C-7.921 7.1 -11.1 3.921 -11.1 0C-11.1 -3.921 -7.921 -7.1 -4 -7.1L-2.6 -7.1ZM14.4 -10L13 -10C7.477 -10 3 -5.523 3 0C3 5.523 7.477 10 13 10L14.4 10L14.4 7.1L13 7.1C9.079 7.1 5.9 3.921 5.9 0C5.9 -3.921 9.079 -7.1 13 -7.1L14.4 -7.1ZM6 -1.45L13.1 -1.45L13.1 1.45L6 1.45Z"

export const boardLogos = {
  espressif: { path: ESPRESSIF, height: 10 },
  fcc: { path: FCC_SYMBOL, height: 10 },
  ce: { path: CE, height: 20 },
  raspberryPi: { path: RASPBERRY_PI, height: 10 },
  bouffaloLab: { path: BOUFFALO_LAB, height: 10 },
  sipeed: { path: SIPEED, height: 10 },
  wifi: { path: WI_FI, height: 10 },
  wemosD1: { path: WEMOS_D1, height: 6 },
  st:{ path:st, height:100*ST_LOGO_ASPECT },
  stRounded:{ path:ST_ROUNDED, height:6.13 },
  stClosed:{ path:ST_CLOSED, height:5.57 },
  wave:{ path:wave, height:9.32 },
  waveCloud:{ path:WAVE_CLOUD, height:4.69 },
  dfrobotHead:{ path:DFROBOT_HEAD, height:4.81 },
  dfrobotGas:{ path:DFROBOT_GAS, height:4.53 },
  resetArrow: { path: RESET_ARROW, height: 2.19, directional: true },
  usbArrow: { path: USB_ARROW, height: 1.78, directional: true },
  flashArrow: { path: FLASH_ARROW, height: 2.6, directional: true },
  turnArrow:{ path:TURN_ARROW, height:2.76 },
  registered:{ path:REGISTERED, height:2.37 },
  netduino:{ path:NETDUINO, height:9.09 },
  centrePositive:{ path:CENTRE_POSITIVE, height:1.58 },
  nucleo:{ path:nucleo, height:5.55 },
  esd:{ path:esd, height:86.6 },
  leadFree:{ path:leadFree, height:2*LEAD_FREE.r },
  crossedBin:{ path:vector(crossedBin), height:5.52 },
  esdOutline:{ path:vector(esdOutline), height:5.72 },
  rcwl:{ path:RCWL_MARK, height:6.04 },
  parallax:{ path:PARALLAX_MARK, height:1.46 },
  ping:{ path:PING_MARK, height:3.23 },
  jsn:{ path:JSN_MARK, height:5.16 },
  adafruit:{ path:ADAFRUIT_MARK, height:4.87 },
} as const
