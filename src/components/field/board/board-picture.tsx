import { createRoot, type Root } from "react-dom/client"
import { flushSync } from "react-dom"
import { unionOf, type Rect } from "@/schematic/geometry"
import { boardLayoutOf } from "@/schematic/boards/seal"
import { getDef } from "@/schematic/registry"
import type { PartState, PlacedObject } from "@/schematic/types"
import { BoardView } from "../BoardView"
import type { Terminals } from "../PinLayer"
import { fullDetail } from "../detail"
import type { LiveFeed } from "../live-feed"

export type BoardPicture = { image: CanvasImageSource; pins: CanvasImageSource; at: Rect }
export type BoardTerminals = Partial<Pick<Terminals, "connected" | "contacts" | "covered" | "netColor" | "routes">>
export type LiveBoards = { parts: Record<string, PartState>; lampsOf: (objectId: string) => LiveFeed | undefined }

const painted = [
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "vector-effect",
  "opacity", "color", "display", "visibility", "filter", "clip-path", "mix-blend-mode",
] as const

function paintedStyle(node: SVGElement): string {
  const style = getComputedStyle(node)
  const names = node.style.transform ? [...painted, "transform"] : painted
  return names.map((name) => `${name}:${style.getPropertyValue(name)}`).join(";")
}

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

function paintTexts(context: CanvasRenderingContext2D, svg: SVGSVGElement, onCanvas: DOMMatrix) {
  context.textAlign = "left"
  context.textBaseline = "alphabetic"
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

async function shapesOf(svg: SVGSVGElement, width: number, height: number, onCanvas: DOMMatrix): Promise<HTMLImageElement> {
  const copy = svg.cloneNode(true) as SVGSVGElement
  const nodes = svg.querySelectorAll<SVGElement>("*")
  const copies = copy.querySelectorAll<SVGElement>("*")
  nodes.forEach((node, i) => {
    copies[i].removeAttribute("class")
    copies[i].setAttribute("style", paintedStyle(node))
  })
  const glasses = copy.querySelectorAll("canvas")
  svg.querySelectorAll("canvas").forEach((canvas, i) => {
    const slot = glasses[i].closest("foreignObject")!
    const picture = document.createElementNS("http://www.w3.org/2000/svg", "image")
    for (const side of ["x", "y", "width", "height"]) picture.setAttribute(side, slot.getAttribute(side)!)
    picture.setAttribute("preserveAspectRatio", "none")
    picture.setAttribute("opacity", getComputedStyle(canvas).opacity)
    picture.setAttribute("href", canvas.toDataURL())
    slot.replaceWith(picture)
  })
  copy.querySelectorAll("text").forEach((text) => text.remove())
  await Promise.all([...copy.querySelectorAll("image")].map(async (image) => image.setAttribute("href", await embedded(image.getAttribute("href") ?? ""))))
  const layer = document.createElementNS("http://www.w3.org/2000/svg", "g")
  layer.setAttribute("transform", onCanvas.multiply(svg.getScreenCTM()!).toString())
  layer.append(...copy.childNodes)
  copy.append(layer)
  copy.removeAttribute("class")
  copy.removeAttribute("style")
  copy.removeAttribute("viewBox")
  copy.setAttribute("width", String(width))
  copy.setAttribute("height", String(height))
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
  private readonly body: SVGSVGElement
  private readonly pins: SVGSVGElement

  private constructor(stage: HTMLElement, root: Root) {
    this.stage = stage
    this.root = root
    this.body = stage.querySelector<SVGSVGElement>('svg[data-slot="component"]')!
    this.pins = stage.querySelector<SVGSVGElement>('svg[data-slot="pins"]')!
    const origin = stage.getBoundingClientRect()
    this.at = unionOf([this.body.querySelector("[data-face]")!, this.pins.querySelector("[data-pins]")!].map(node => {
      const { x, y, width, height } = node.getBoundingClientRect()
      return { x: x - origin.x, y: y - origin.y, w: width, h: height }
    }).filter(rect => rect.w && rect.h))
  }

  static mount(host: Element, object: PlacedObject, grid: number, { parts, lampsOf }: LiveBoards, terminals?: BoardTerminals): StagedBoard | undefined {
    const def = getDef(object.def)
    if (!def || !boardLayoutOf(def)) return undefined
    const stage = document.createElement("div")
    stage.setAttribute("aria-hidden", "true")
    stage.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;pointer-events:none"
    host.append(stage)
    const root = createRoot(stage)
    flushSync(() => root.render(
      <BoardView object={object} def={def} grid={grid} detail={fullDetail(grid)} parts={parts} lamps={lampsOf(object.id)} terminals={terminals} />,
    ))
    return new StagedBoard(stage, root)
  }

  async paint(pixels: number): Promise<BoardPicture> {
    await document.fonts.ready
    const { x, y, w, h } = this.at
    const [width, height] = [Math.ceil(w * pixels), Math.ceil(h * pixels)]
    const at = { x, y, w: width / pixels, h: height / pixels }
    const origin = this.stage.getBoundingClientRect()
    const onCanvas = new DOMMatrix().scale(pixels).translate(-x - origin.x, -y - origin.y)
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext("2d")
    if (!context) throw new Error("The browser gave no canvas to draw the board on")
    context.drawImage(await shapesOf(this.body, width, height, onCanvas), 0, 0, width, height)
    paintTexts(context, this.body, onCanvas)
    const pins = await shapesOf(this.pins, width, height, onCanvas)
    return { image: canvas, pins, at }
  }

  remove() {
    this.root.unmount()
    this.stage.remove()
  }
}
