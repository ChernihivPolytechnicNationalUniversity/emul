import { intersects, type Rect } from "@/schematic/geometry"

type View = { x: number; y: number; scale: number }

export class LiveView {
  private view: View
  private readonly listeners = new Set<() => void>()
  private window: Rect | undefined
  private moving = false

  constructor(view: View) {
    this.view = view
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  get scale() {
    return this.view.scale
  }

  follows(area: Rect) {
    return !this.moving || !this.window || intersects(area, this.window)
  }

  show(view: View, { width, height }: { width: number; height: number }, moving: boolean) {
    const same = view.scale === this.view.scale && moving === this.moving
    this.view = view
    this.moving = moving
    this.window = width && height ? { x: -view.x / view.scale, y: -view.y / view.scale, w: width / view.scale, h: height / view.scale } : undefined
    if (!same) for (const listener of this.listeners) listener()
  }
}
