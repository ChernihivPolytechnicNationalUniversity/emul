import type { AirMessage } from "./air"
import type { Apart } from "./doc"

export type Interference = "some" | "heavy"
/** How a radio meets the air: the power it sends with and the level at which it still loses one frame in ten. */
export type Phy = { dbm: number; needs: number; widthMhz: number }

export const BOARD_DISTANCE = 1
const NEIGHBOURS: Record<Interference, { dbm: number; busy: number }> = { some: { dbm: -75, busy: 0.3 }, heavy: { dbm: -60, busy: 0.6 } }
const NOISE_DBM = -96
const LOSS_EXPONENT = 28
const EDGE_LOSS = 0.1
const STEEPNESS = 1.5
const WIFI_WIDTH_MHZ = 20

/** Indoors, on one floor (ITU-R P.1238). */
export const pathLoss = (metres: number, mhz: number) => 20 * Math.log10(mhz) + LOSS_EXPONENT * Math.log10(Math.max(1, metres)) - 28
export const levelAt = (dbm: number, metres: number, mhz: number) => Math.round(dbm - pathLoss(metres, mhz))
/** Another sender on the channel: how strong it is here and for what share of the time it sends. */
export type Busy = { dbm: number; busy: number }
/** The share of frames lost at a level, with neighbours that hold the channel for part of the time. Noise and neighbours thin out alike in a narrower channel. */
export function lossAt(dbm: number, needs: number, interference?: Interference, traffic: readonly Busy[] = []): number {
  const faded = (level: number) => 1 / (1 + (1 / EDGE_LOSS - 1) * Math.exp(STEEPNESS * (level - needs)))
  const others = interference ? [NEIGHBOURS[interference], ...traffic] : traffic
  return others.reduce((loss, { dbm: other, busy }) => {
    const masked = dbm - 10 * Math.log10(1 + 10 ** ((other - NOISE_DBM) / 10))
    return (1 - busy) * loss + busy * Math.max(loss, faded(masked))
  }, faded(dbm))
}
export const wifiMhz = (channel: number) => 2407 + 5 * channel

/** What a board knows of its Wi-Fi traffic: itself, and the routers that send to it with their own distance. */
export type WifiSource = { dbm: number; metres?: number; busy: number }

/** The space around one object: how far the others are and which Wi-Fi channels are crowded. */
export class Space {
  private readonly object: string
  private readonly metres = new Map<string, number>()
  private crowds: { mhz: number; interference: Interference }[] = []
  private readonly traffic = new Map<string, { mhz: number; sources: readonly WifiSource[] }>()
  private seed: number

  constructor(object: string) {
    this.object = object
    this.seed = [...object].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 0x01000193), 0x811c9dc5) || 1
  }
  take(m: AirMessage) {
    if (m.t === "apart") this.placed(m.apart)
    else if (m.t === "offers") this.crowds = m.offers.flatMap(({ channel, interference }) => (interference ? [{ mhz: wifiMhz(channel), interference }] : []))
    else if (m.t === "traffic" && m.board !== this.object) this.traffic.set(m.board, { mhz: wifiMhz(m.channel), sources: m.sources })
    else if (m.t === "hello" || m.t === "reset") this.traffic.delete(m.board)
  }
  private placed(apart: Apart[]) {
    this.metres.clear()
    for (const { a, b, distance } of apart) if (a === this.object || b === this.object) this.metres.set(a === this.object ? b : a, distance)
  }
  level(other: string, { dbm }: Phy, mhz: number) {
    return levelAt(dbm, this.metres.get(other) ?? BOARD_DISTANCE, mhz)
  }
  /** Whether one frame gets from here to the other object, or back: the way is the same. */
  carries(other: string, phy: Phy, mhz: number) {
    const meets = (c: { mhz: number }) => Math.abs(c.mhz - mhz) < (WIFI_WIDTH_MHZ + phy.widthMhz) / 2
    const near = this.crowds.filter(meets)
    const crowd = near.find((c) => c.interference === "heavy") ?? near[0]
    const traffic = [...this.traffic].flatMap(([board, t]) => (meets(t) ? t.sources.map(({ dbm, metres, busy }) => ({ dbm: levelAt(dbm, metres ?? this.metres.get(board) ?? BOARD_DISTANCE, t.mhz), busy })) : []))
    return this.chance() >= lossAt(this.level(other, phy, mhz), phy.needs, crowd?.interference, traffic)
  }
  private chance() {
    let x = this.seed
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    this.seed = x | 0
    return (x >>> 0) / 2 ** 32
  }
}
