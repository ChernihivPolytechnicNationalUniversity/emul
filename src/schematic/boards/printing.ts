import { boardBracket, boardLine, boardText, type BracketSpec } from "@/schematic/board-print"
import { contactPrint, type SilkMark } from "@/schematic/silkscreen"
import { boardLogos } from "./board-logos"
import { unoPrint } from "./uno-print"

type At = { x: number; y: number; angle?: number }
type Text = At & { kind: "BoardText"; text: string; size: number; inverse?: boolean; anchor?: "start" | "middle" | "end" }
type Legend = At & { kind: "BoardText"; legend: string }
type Logo = At & { kind: "BoardLogo"; logo: string; scale?: number }
type Line = At & { kind: "BoardLine"; length: number; stroke: number }
type Bracket = At & BracketSpec & { kind: "BoardBracket" }
export type BoardPrint = Text | Legend | Logo | Line | Bracket

const logos: Record<string, SilkMark> = {
  ...Object.fromEntries(Object.entries(boardLogos).map(([id,logo]) => [id,{ role:"logo",x:0,y:0,...logo }])),
  arduino: unoPrint.Arduino, unoR3: unoPrint["Uno R3"],
}
const nanoGrounds = ["J1-4","J2-2"].map(id => ["Nano "+id,contactPrint([{ id, kind: "gnd", label: "GND" }],0,0,1.6,2.9)] as const)
const legends = Object.fromEntries([...Object.entries(unoPrint).filter(([,mark]) => mark.role === "legend" || mark.role === "contact"),...nanoGrounds])

function known(catalogue: Record<string, SilkMark>, id: string) {
  if (!Object.hasOwn(catalogue,id)) throw Error("Unknown board print " + id)
  return catalogue[id]
}

function silkMark(print: BoardPrint): SilkMark {
  const { x,y,angle = 0 } = print
  switch (print.kind) {
    case "BoardLine": return boardLine({ x,y,angle,scale:1 },print.length,print.stroke)
    case "BoardBracket": return boardBracket({ x,y,angle,scale:1 },print)
    case "BoardLogo": return { ...known(logos,print.logo),x,y,angle,scale:print.scale ?? 1 }
    case "BoardText": {
      if ("legend" in print) return { ...known(legends,print.legend),x,y }
      const mark = boardText({ x,y,angle,scale:1 },print.text,print.size,!!print.inverse)
      return print.anchor ? { ...mark,texts:mark.texts!.map(text => ({ ...text,anchor:print.anchor })) } as SilkMark : mark
    }
  }
}

export function boardMarks(prints: readonly BoardPrint[]) {
  return prints.map(silkMark)
}
