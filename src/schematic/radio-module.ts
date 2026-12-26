import { boardMarks, type BoardPrint, type StoredLogo } from "./boards/printing"
import { turnedBy } from "./oriented-box"
import type { AntennaTrace } from "./printed-antenna"

export const radioSize = { width: 16, height: 24 }
export const firstSideLandY = -3.5
export const shield = { width: 12.5, height: 15.5, y: 3.25 }
type Face = {
  angle: number
  trace: AntennaTrace
  antenna: [x: number, y: number]
  side: [width: number, depth: number]
  base: [width: number, depth: number]
  print: BoardPrint[]
}

const logo = (logo: StoredLogo, x: number, y: number, height: number): BoardPrint =>
  ({ kind: "BoardLogo", logo, x, y, scale: height / 10 })
const line = (text: string, x: number, y: number, size: number, block?: string): BoardPrint =>
  ({ kind: "BoardText", text, x, y, size, block })

function identification(ai: boolean): BoardPrint[] {
  return [
    ai ? line("Ai", -4.55, -3.5, 2.45) : logo("espressif", -4.55, -3.5, 4),
    logo("wifi", 2.75, -3.5, 3.65),
    line("MODEL", -4.7, -.47, 1.18, "identity"),
    line("VENDOR", -4.35, .9, 1.18, "identity"),
    line("ESP8266MOD", 2.86, -.47, 1.18, "identity"),
    ...ai ? [line("AI-THINKER", 2.86, .9, 1.18, "identity")] : [],
    logo("fcc", -4.43, 3.72, 3.4),
    line("ISM 2.4GHz", 2.94, 2.33, 1.15, "radio"),
    line("PA  +25dBm", 2.94, 3.7, 1.15, "radio"),
    line("802.11b/g/n", 2.94, 5.07, 1.15, "radio"),
  ]
}

export const radioModules = {
  "NodeMCU DevKit": { angle: 90, trace: "ESP-12E", antenna: [.82,-8.62], side: [1.1,1.4], base: [.95,.65], print: identification(false) },
  "NodeMCU V3": { angle: -90, trace: "ESP-12E", antenna: [.94,-8.28], side: [1.3,1.45], base: [1.3,.7], print: identification(true) },
  "D1 R1": { angle: 90, trace: "ESP-12E", antenna: [.94,-8.54], side: [1.05,1.45], base: [1,.75], print: identification(false) },
  "D1 R2": {
    angle: -90, trace: "D1 R2", antenna: [.3,-9.14], side: [1.1,1.5], base: [.95,.65],
    print: [
      line("WeMos", 0, -3.15, 3.6),
      line("MODEL ESP-8266", 0, .42, 1.4),
      logo("fcc", -4.45, 3.45, 3.4),
    ],
  },
} satisfies Record<string, Face>

export type RadioModel = keyof typeof radioModules

export function shieldMarks(model: RadioModel) {
  const { angle, print } = radioModules[model]
  const place = turnedBy(angle, { x: 0, y: shield.y })
  return boardMarks(print).map(mark => ({ ...mark, ...place(mark), angle }))
}
