import { intersects, type Rect } from "@/schematic/geometry"

type View = { x: number; y: number; scale: number }

type Watch = { area: Rect; tell: (inSight: boolean) => void; inSight: boolean }

export class LiveView {
  private view: View
  private readonly listeners = new Set<() => void>()
  private readonly watches = new Set<Watch>()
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
    return !this.moving || this.sees(area)
  }

  watch(area: Rect, tell: (inSight: boolean) => void) {
    const watch = { area, tell, inSight: this.sees(area) }
    this.watches.add(watch)
    tell(watch.inSight)
    return () => void this.watches.delete(watch)
  }

  private sees(area: Rect) {
    return !this.window || intersects(area, this.window)
  }

  show(view: View, { width, height }: { width: number; height: number }, moving: boolean) {
    const same = view.scale === this.view.scale && moving === this.moving
    this.view = view
    this.moving = moving
    this.window = width && height ? { x: -view.x / view.scale, y: -view.y / view.scale, w: width / view.scale, h: height / view.scale } : undefined
    for (const watch of this.watches) {
      const inSight = this.sees(watch.area)
      if (inSight === watch.inSight) continue
      watch.inSight = inSight
      watch.tell(inSight)
    }
    if (!same) for (const listener of this.listeners) listener()
  }
}
