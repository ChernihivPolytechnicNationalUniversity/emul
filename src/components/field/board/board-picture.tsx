import { createRoot, type Root } from "react-dom/client"
import { flushSync } from "react-dom"
import { bodyCentre, orientationOf, type Rect } from "@/schematic/geometry"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { faceOffset } from "@/schematic/boards/mirror"
import type { HeaderRotation } from "@/schematic/pin-header"
import { getDef } from "@/schematic/registry"
import type { PartState, PlacedObject } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import type { Lamps } from "@/components/field/smd-led-detail"
import { BoardFace, type BoardShare } from "./BoardFace"
import { partStatesOf } from "./live-board"

export type BoardPicture = { image: HTMLCanvasElement; at: Rect }
export type LiveBoards = { parts: Record<string, PartState>; lampsOf: (objectId: string) => Lamps | undefined }

const painted = [
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "vector-effect",
  "opacity", "color", "display", "visibility", "filter", "clip-path", "mix-blend-mode",
] as const

async function embedded(href: string): Promise<string> {
  if (href.startsWith("data:")) return href
  const file = await (await fetch(href)).blob()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

function visibility(node: Element, root: Element): number {
  let seen = 1
  for (let at: Element | null = node; at && at !== root; at = at.parentElement) {
    const style = getComputedStyle(at)
    if (style.display === "none" || style.visibility === "hidden") return 0
    seen *= Number(style.opacity)
  }
  return seen
}

function paintTexts(context: CanvasRenderingContext2D, svg: SVGSVGElement, device: number) {
  context.textAlign = "left"
  context.textBaseline = "alphabetic"
  context.textRendering = "geometricPrecision"
  const { left, top } = svg.getBoundingClientRect()
  const onCanvas = new DOMMatrix().scale(device).translate(-left, -top)
  for (const text of svg.querySelectorAll("text")) {
    const matrix = text.getScreenCTM()
    const alpha = visibility(text, svg)
    if (!matrix || !alpha) continue
    let from = 0
    for (const run of text.childNodes) {
      const line = run.textContent ?? ""
      if (!line) continue
      const style = getComputedStyle(run instanceof Element ? run : text)
      const start = text.getStartPositionOfChar(from)
      from += line.length
      context.setTransform(onCanvas.multiply(matrix))
      context.globalAlpha = alpha * Number(style.fillOpacity)
      context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      context.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing
      context.fillStyle = style.fill
      context.fillText(line, start.x, start.y)
    }
  }
}

async function shapesOf(svg: SVGSVGElement): Promise<HTMLImageElement> {
  const copy = svg.cloneNode(true) as SVGSVGElement
  const nodes = svg.querySelectorAll<SVGElement>("*")
  const copies = copy.querySelectorAll<SVGElement>("*")
  nodes.forEach((node, i) => {
    const style = getComputedStyle(node)
    copies[i].removeAttribute("class")
    copies[i].setAttribute("style", painted.map((name) => `${name}:${style.getPropertyValue(name)}`).join(";"))
  })
  copy.querySelectorAll("text").forEach((text) => text.remove())
  await Promise.all([...copy.querySelectorAll("image")].map(async (image) => image.setAttribute("href", await embedded(image.getAttribute("href") ?? ""))))
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: "image/svg+xml" }))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return image
  } finally {
    URL.revokeObjectURL(url)
  }
}

export class StagedBoard {
  readonly at: Rect
  private readonly stage: HTMLElement
  private readonly root: Root
  private readonly svg: SVGSVGElement

  private constructor(stage: HTMLElement, root: Root) {
    this.stage = stage
    this.root = root
    this.svg = stage.querySelector("svg")!
    const { x, y, width, height } = this.svg.getBBox()
    this.at = { x, y, w: width, h: height }
  }

  static mount(host: Element, object: PlacedObject, grid: number, pixels: number, { parts, lampsOf }: LiveBoards, share: BoardShare = "all"): StagedBoard | undefined {
    const def = getDef(object.def)
    const layout = def && boardLayoutOf(def)
    if (!def || !layout) return undefined
    const { rotation, mirror } = orientationOf(object)
    const centre = bodyCentre(def, { rotation, mirror })
    const offset = faceOffset(layout, mirror)
    const stage = document.createElement("div")
    stage.setAttribute("aria-hidden", "true")
    stage.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;pointer-events:none"
    host.append(stage)
    const root = createRoot(stage)
    flushSync(() => root.render(
      <svg xmlns="http://www.w3.org/2000/svg">
        <g transform={`translate(${object.x + centre.x * grid} ${object.y + centre.y * grid}) rotate(${rotation}) translate(${(-def.width * grid) / 2} ${(-def.height * grid) / 2}) scale(${grid / MM_PER_CELL}) translate(${offset.x} ${offset.y})`}>
          <BoardFace focus share={share} layout={layout} source={def} rotation={rotation as HeaderRotation} mirror={mirror} px={(grid * pixels) / MM_PER_CELL} states={partStatesOf(parts, object.id)} lamps={lampsOf(object.id)} />
        </g>
      </svg>,
    ))
    return new StagedBoard(stage, root)
  }

  async paint(pixels: number, device = 1): Promise<BoardPicture> {
    const { x, y, w, h } = this.at
    const [width, height] = [Math.ceil(w * pixels), Math.ceil(h * pixels)]
    const at = { x, y, w: width / pixels, h: height / pixels }
    this.svg.setAttribute("width", String(width / device))
    this.svg.setAttribute("height", String(height / device))
    this.svg.setAttribute("viewBox", `${at.x} ${at.y} ${at.w} ${at.h}`)
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext("2d")
    if (!context) throw new Error("The browser gave no canvas to draw the board on")
    context.drawImage(await shapesOf(this.svg), 0, 0, width, height)
    paintTexts(context, this.svg, device)
    return { image: canvas, at }
  }

  remove() {
    this.root.unmount()
    this.stage.remove()
  }
}
