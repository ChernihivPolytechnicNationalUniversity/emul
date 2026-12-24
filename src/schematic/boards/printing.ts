import { boardBracket, boardLine, boardText, type BracketSpec, type TextAnchor } from "@/schematic/board-print"
import { contactPrint, type SilkMark } from "@/schematic/silkscreen"
import { boardLogos } from "./board-logos"
import { unoPrint } from "./uno-print"

type At = { x: number; y: number; angle?: number }
type Text = At & { kind: "BoardText"; text: string; size: number; inverse?: boolean; anchor?: TextAnchor; block?: string }
type Legend = Omit<At,"angle"> & { kind: "BoardText"; legend: string }
type Logo = At & { kind: "BoardLogo"; logo: string; scale?: number }
type Line = At & { kind: "BoardLine"; length: number; stroke: number }
type Bracket = At & BracketSpec & { kind: "BoardBracket" }
export type BoardPrint = Text | Legend | Logo | Line | Bracket

export type StoredLogo = keyof typeof boardLogos | "arduino" | "unoR3"
export const storedLogos = {
  ...Object.fromEntries(Object.entries(boardLogos).map(([id,logo]) => [id,{ role:"logo",x:0,y:0,...logo }])) as Record<keyof typeof boardLogos, SilkMark>,
  arduino: unoPrint.Arduino, unoR3: unoPrint["Uno R3"],
} satisfies Record<StoredLogo, SilkMark>
const nanoGrounds = ["J1-4","J2-2"].map(id => ["Nano "+id,contactPrint([{ id, kind: "gnd", label: "GND" }],0,0,1.6,2.9)] as const)
const legends = Object.fromEntries([...Object.entries(unoPrint).filter(([,mark]) => mark.role === "legend" || mark.role === "contact"),...nanoGrounds])

function known(catalogue: Record<string, SilkMark>, id: string) {
  if (!Object.hasOwn(catalogue,id)) throw Error("Unknown board print " + id)
  return catalogue[id]
}

function silkMark(print: BoardPrint): SilkMark {
  const { x,y } = print
  const angle = "angle" in print ? print.angle ?? 0 : 0
  switch (print.kind) {
    case "BoardLine": return boardLine({ x,y,angle,scale:1 },print.length,print.stroke)
    case "BoardBracket": return boardBracket({ x,y,angle,scale:1 },print)
    case "BoardLogo": return { ...known(storedLogos,print.logo),x,y,angle,scale:print.scale ?? 1 }
    case "BoardText": {
      if ("legend" in print) return { ...known(legends,print.legend),x,y }
      return { ...boardText({ x,y,angle,scale:1 },print.text,print.size,!!print.inverse,print.anchor),...print.block && { block: print.block } }
    }
  }
}

export function boardMarks(prints: readonly BoardPrint[]) {
  return prints.map(silkMark)
}
