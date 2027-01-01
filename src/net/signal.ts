import { levelAt, lossAt, type Interference } from "./medium"

export { BOARD_DISTANCE, type Interference } from "./medium"
export const INTERFERENCE: { value: Interference | "none"; label: string; note?: string }[] = [
  { value: "none", label: "None" },
  { value: "some", label: "Some", note: "A few neighbours on the channel. Weak signals suffer, a strong one hardly notices." },
  { value: "heavy", label: "Heavy", note: "A crowded channel. Even a strong signal gets slower, a weak one drops out." },
]

export const DEFAULT_DISTANCE = 8
export const MAX_DISTANCE = 1000
const MHZ = 2437
export const ROUTER_DBM = 20
export const BOARD_DBM = { b: 16, g: 14 }
const DSSS = [1, 2, 5.5, 11]
const SENSITIVITY: [mbps: number, dbm: number][] = [[54, -70], [48, -71], [36, -75], [24, -79], [18, -82], [12, -84], [11, -85], [9, -86], [5.5, -87], [6, -88], [2, -89], [1, -90]]
const HOPELESS = 0.9

export const routerLevel = (metres = DEFAULT_DISTANCE) => levelAt(ROUTER_DBM, metres, MHZ)
export const boardLevel = (metres = DEFAULT_DISTANCE, mbps = 1) => levelAt(DSSS.includes(mbps) ? BOARD_DBM.b : BOARD_DBM.g, metres, MHZ)

export function frameLoss(dbm: number, mbps: number, interference?: Interference): number {
  const needed = (SENSITIVITY.find(([rate]) => rate === mbps) ?? SENSITIVITY.find(([rate]) => rate <= mbps) ?? SENSITIVITY[0])[1]
  return lossAt(dbm, needed, interference)
}
export function bestRate(dbm: number, onlyB = false, interference?: Interference): number {
  const speed = (rate: number) => rate * (1 - frameLoss(dbm, rate, interference))
  return SENSITIVITY.map(([rate]) => rate).filter((rate) => !onlyB || DSSS.includes(rate)).reduce((best, rate) => (speed(rate) > speed(best) ? rate : best), 1)
}
export const outOfReach = (metres?: number) => frameLoss(boardLevel(metres), 1) > HOPELESS
export const airtimeUs = (bytes: number, mbps: number) => (DSSS.includes(mbps) ? 192 : 20) + (bytes * 8) / mbps
export const quality = (dbm: number) => (dbm >= -60 ? "strong" : dbm >= -75 ? "good" : dbm >= -85 ? "weak" : "barely there")
