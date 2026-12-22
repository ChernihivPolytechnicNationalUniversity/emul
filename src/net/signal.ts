export type Interference = "some" | "heavy"
export const INTERFERENCE: { value: Interference | "none"; label: string; note?: string }[] = [
  { value: "none", label: "None" },
  { value: "some", label: "Some", note: "A few neighbours on the channel. One frame in five is lost and sent again." },
  { value: "heavy", label: "Heavy", note: "A crowded channel. Three frames in five are lost: expect delays and drops." },
]
const COLLISIONS: Record<Interference, number> = { some: 0.2, heavy: 0.6 }

export const DEFAULT_DISTANCE = 8
export const MAX_DISTANCE = 1000
export const BOARD_DISTANCE = 1
const MHZ = 2437
const LOSS_EXPONENT = 28
const ROUTER_DBM = 20
const BOARD_DBM = { b: 16, g: 14 }
const DSSS = [1, 2, 5.5, 11]
const SENSITIVITY: [mbps: number, dbm: number][] = [[54, -70], [48, -71], [36, -75], [24, -79], [18, -82], [12, -84], [11, -85], [9, -86], [5.5, -87], [6, -88], [2, -89], [1, -90]]
const EDGE_LOSS = 0.1
const STEEPNESS = 1.5
const HOPELESS = 0.9

const pathLoss = (metres: number) => 20 * Math.log10(MHZ) + LOSS_EXPONENT * Math.log10(Math.max(1, metres)) - 28
export const routerLevel = (metres = DEFAULT_DISTANCE) => Math.round(ROUTER_DBM - pathLoss(metres))
export const boardLevel = (metres = DEFAULT_DISTANCE, mbps = 1) => Math.round((DSSS.includes(mbps) ? BOARD_DBM.b : BOARD_DBM.g) - pathLoss(metres))

export function frameLoss(dbm: number, mbps: number, interference?: Interference): number {
  const needed = SENSITIVITY.find(([rate]) => rate === mbps)?.[1] ?? SENSITIVITY[0][1]
  const faded = 1 / (1 + (1 / EDGE_LOSS - 1) * Math.exp(STEEPNESS * (dbm - needed)))
  return 1 - (1 - faded) * (1 - (interference ? COLLISIONS[interference] : 0))
}
export const bestRate = (dbm: number, onlyB = false) => SENSITIVITY.find(([rate, needed]) => dbm >= needed && (!onlyB || DSSS.includes(rate)))?.[0] ?? 1
export const outOfReach = (metres?: number) => frameLoss(boardLevel(metres), 1) > HOPELESS
export const airtimeUs = (bytes: number, mbps: number) => (DSSS.includes(mbps) ? 192 : 20) + (bytes * 8) / mbps
export const quality = (dbm: number) => (dbm >= -60 ? "strong" : dbm >= -75 ? "good" : dbm >= -85 ? "weak" : "barely there")
