import type { Placement } from "./print-controls"
import { useEffect, useState } from "react"
import { EPSILON } from "@/components/menu/Logo"
import { boardBracket, boardLine, boardLogo, boardText } from "@/schematic/board-print"
import { GRID } from "@/schematic/grid"
import { cut, pcb, roundedBox } from "@/schematic/pcb"
import type { SilkMark } from "@/schematic/silkscreen"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { readLogo, type LogoImage } from "./logo-file"
import { PCB } from "./PCB"

const sample = pcb(44, 18, [cut("Mount", 3, 3, 1.25), cut("Mount", 41, 15, 1.25)], roundedBox(44, 18, 1.5))

function centre({ dx, dy, angle, size }: Placement) {
  return { x: sample.width / 2 + dx, y: sample.height / 2 + dy, angle, scale: size / 100 }
}

function Sheet({ zoom, marks }: { zoom: number; marks: SilkMark[] }) {
  return <div className="max-w-full overflow-auto p-3">
    <div className="mx-auto w-fit"><PCB profile={sample} printing={marks} pxPerMm={GRID * zoom / (100 * MM_PER_CELL)} name="Printed sample" /></div>
  </div>
}

export function BoardText(args: Placement & { showText: boolean; text: string; textSize: number; inverse: boolean }) {
  const text = args.showText ? args.text.trim() : ""
  return <Sheet zoom={args.zoom} marks={text ? [boardText(centre(args), text, args.textSize, args.inverse)] : []} />
}

type BracketSettings = Placement & { showBracket: boolean; text: string; textSize: number; length: number; stroke: number; arm: number; gap: number; flip: boolean }

export function BoardBracket(args: BracketSettings) {
  const { showBracket, textSize: size, length, stroke, arm, gap, flip } = args
  const text = args.text.trim()
  return <Sheet zoom={args.zoom} marks={showBracket && text ? [boardBracket(centre(args), { text, size, length, stroke, arm, gap, flip })] : []} />
}

type LineSettings = Placement & { showLine: boolean; length: number; stroke: number }

function rule(args: LineSettings) {
  return args.showLine && args.length > 0 ? [boardLine(centre(args), args.length, args.stroke)] : []
}

function epsilon(at: ReturnType<typeof centre>, height: number): SilkMark {
  return { ...at, role: "logo", height: 58.3, scale: at.scale * height / 58.3, path: EPSILON, origin: [-31.65, 25.25] }
}

export function BoardLine(args: LineSettings) {
  return <Sheet zoom={args.zoom} marks={rule(args)} />
}

export function CombinedPrint(args: LineSettings) {
  const fixed = centre({ ...args, dx: 0, dy: 0, angle: 0, size: 100 })
  return <Sheet zoom={args.zoom} marks={[
    epsilon({ ...fixed, x: fixed.x - 14 }, 4),
    boardText({ ...fixed, x: fixed.x - 6 }, "DIGITAL", 2, true),
    ...rule(args),
  ]} />
}

async function loadImage(url: string) {
  if (!url.startsWith("blob:" + window.location.origin + "/")) throw Error("Expected a local file")
  const response = await fetch(url)
  if (!response.ok) throw Error("Unreadable SVG")
  return readLogo(await response.blob())
}

export function BoardLogo(args: Placement & { symbol: boolean; symbolHeight: number; files?: string[] }) {
  const [loaded, change] = useState<{ url: string; image?: LogoImage }>()
  const url = args.files?.[0]
  const multiple = (args.files?.length ?? 0) > 1
  useEffect(() => {
    if (!url || multiple) return
    let active = true
    loadImage(url).then(image => {
      if (active) change({ url, image })
    }, () => {
      if (active) change({ url })
    })
    return () => { active = false }
  }, [url, multiple])
  const at = centre(args)
  const image = loaded && loaded.url === url ? loaded.image : undefined
  const invalid = multiple || (url && loaded?.url === url && !image)
  const mark = image ? boardLogo(at, args.symbolHeight, image) : epsilon(at, args.symbolHeight)
  return <>
    <Sheet marks={args.symbol && !invalid ? [mark] : []} zoom={args.zoom} />
    {args.symbol && invalid && <p role="alert">Choose one static SVG with a viewBox or dimensions. Use inline presentation attributes and local shapes only.</p>}
  </>
}
