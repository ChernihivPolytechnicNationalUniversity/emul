import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, type PartState } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { spawnNodeCore } from "../../scripts/lib/core-threads"
import { stm32Build } from "./usb-device"

/** A board alone on the field running an image of firmware/stm32, its core in this thread or in a worker. */
export function usbBench(def: string, image: string, workers: boolean, each?: (snap: Snapshot) => void) {
  const { place, doc } = builder(GRID)
  const u = place(def, 0, 0, { firmware: image, firmwareData: stm32Build(image).toString("base64") })
  const loop = new SimLoop()
  if (workers) loop.spawnCore = () => spawnNodeCore()
  let parts: Record<string, PartState> = { ...doc.parts }
  loop.setDoc(doc)
  loop.setParts(parts)
  loop.setRunning(true)
  let clock = 0
  let snap: Snapshot | null = null
  return {
    loop,
    u,
    doc,
    snap: () => snap,
    usb: () => snap?.mcus[u.id]?.usb,
    async advance(seconds: number) {
      const end = clock + seconds * 1000
      while (clock < end - 1e-9) {
        clock = Math.min(end, clock + 10)
        loop.advance(clock)
        if (workers) await new Promise((r) => setTimeout(r, 0))
        snap = loop.snapshot()
        if (snap) each?.(snap)
      }
    },
    setPart(part: string, state: PartState) {
      parts = { ...parts, [partKey(u.id, part)]: state }
      loop.setParts(parts)
    },
  }
}
