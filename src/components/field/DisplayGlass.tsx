import { useEffect, useLayoutEffect, useRef, type PointerEvent } from "react"
import type { PanelArea } from "@/schematic/display-panel"
import type { Touch } from "@/schematic/boards/controls"
import type { PartDef } from "@/schematic/types"
import { glassColour, paintDisplay, paintScreen } from "./glass-painter"
import type { LiveFeed, LiveObject } from "./live-feed"
import { usePageStill } from "./turn-input"

export type GlassPart = Extract<PartDef, { type: "display" | "screen" }>

function show(canvas: HTMLCanvasElement, part: GlassPart, live: LiveObject) {
  const backlight = !live.live ? 0 : part.backlight ? live.levelOf(part.backlight) : 1
  if (part.type === "display") {
    paintDisplay(canvas, live.display)
    canvas.style.opacity = String(backlight)
    return
  }
  paintScreen(canvas, live.screen, backlight)
  canvas.closest<SVGElement>("[data-display-panel]")?.style.setProperty("--panel-glass", live.screen ? glassColour(live.screen, backlight) : "")
}

export function LiveGlass({ part, feed }: { part: GlassPart; feed: LiveFeed }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const glass = canvas.current!
    const panel = glass.closest<SVGElement>("[data-display-panel]")
    const stop = feed.watch((live) => show(glass, part, live))
    return () => {
      stop()
      panel?.style.removeProperty("--panel-glass")
    }
  }, [part, feed])
  const size = part.type === "display" ? { width: part.width, height: part.height } : undefined
  return <canvas ref={canvas} data-glass={part.id} {...size} className="block h-full w-full" style={part.type === "screen" ? { imageRendering: "pixelated" } : undefined} />
}

type TouchProps = { part: Extract<GlassPart, { type: "display" }>; area: PanelArea; onTouch: (touch: Touch) => void }

export function TouchGlass({ part, area, onTouch }: TouchProps) {
  const at = (event: PointerEvent<SVGRectElement>) => {
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(event.currentTarget.getScreenCTM()!.inverse())
    return { x: (x - area.x) / area.width * part.width, y: (y - area.y) / area.height * part.height }
  }
  const glass = usePageStill<SVGRectElement>(true)
  const finger = useRef<number>(undefined)
  const touch = useRef(onTouch)
  useLayoutEffect(() => { touch.current = onTouch }, [onTouch])
  useEffect(() => {
    const letGo = () => {
      if (finger.current === undefined) return
      finger.current = undefined
      touch.current({ pressed: false })
    }
    window.addEventListener("blur", letGo)
    return () => {
      window.removeEventListener("blur", letGo)
      letGo()
    }
  }, [])
  const release = (event: PointerEvent) => {
    if (finger.current !== event.pointerId) return
    finger.current = undefined
    onTouch({ pressed: false })
  }
  return <rect ref={glass} data-touch={part.id} {...area} fill="transparent" className="cursor-precise touch-none"
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return
      event.stopPropagation()
      event.currentTarget.setPointerCapture(event.pointerId)
      finger.current = event.pointerId
      onTouch({ pressed: true, ...at(event) })
    }}
    onPointerMove={event => {
      if (finger.current === event.pointerId) onTouch({ pressed: true, ...at(event) })
    }}
    onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release} />
}
