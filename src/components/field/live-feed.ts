import type { ObjectSim } from "@/sim/sim-store"
import type { Lamps } from "./smd-led-detail"

export type LiveObject = Pick<ObjectSim, "live" | "display" | "screen" | "pixels"> & { levelOf: (id: string) => number }
export type LiveFeed = Lamps & { watch: (show: (live: LiveObject) => void) => () => void }
