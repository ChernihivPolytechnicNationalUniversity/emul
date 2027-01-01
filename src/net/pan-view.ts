import { levelAt, lossAt } from "./medium"
import { destinationOf, PAN_PHY, type PanMessage, type PanTuning } from "./pan"

const FIRST_MHZ = 2405
const FIRST_CHANNEL = 11
const CHANNEL_MHZ = 5
const HOPELESS = 0.9
/** A program turns its receiver off for moments; only a longer silence means that the board has left. */
const AWAY_MS = 2000
const NO_ADDRESS = 0xfffe
const CHILD_BITS = 0x1ff
const ROUTER_BITS = 0xfc00
/** UDP from port 19788 to port 19788, compressed as in RFC 6282, 4.3: how Thread nodes find and keep each other (MLE). */
const MLE = [0x4d, 0x4c, 0x4d, 0x4c]

export type PanLink = { a: string; b: string; reached: boolean }
export type PanNode = PanTuning & { channel: number; thread: boolean }
export type ThreadRole = { role: "router" | "child"; parent: string | null } | { role: "joining" }

const carriesMle = (frame: Uint8Array) => frame.some((_, n) => MLE.every((v, k) => frame[n + k] === v))
/** The number of a 2.4 GHz channel (IEEE 802.15.4-2020, 10.1.3.3). */
export const panChannel = (mhz: number) => FIRST_CHANNEL + (mhz - FIRST_MHZ) / CHANNEL_MHZ

/** The page's ear on IEEE 802.15.4: which boards are on it, in which networks, and who reaches whom. */
export class PanView {
  readonly nodes = new Map<string, PanNode>()
  private readonly bonds = new Map<string, PanLink>()
  private readonly line: BroadcastChannel
  private readonly leaving = new Map<string, ReturnType<typeof setTimeout>>()
  onChange: () => void = () => {}

  constructor(line: BroadcastChannel) {
    this.line = line
    line.onmessage = (e) => this.take(e.data as PanMessage)
    line.postMessage({ t: "pan-hello", board: "" } satisfies PanMessage)
  }
  close() {
    for (const timer of this.leaving.values()) clearTimeout(timer)
    this.line.close()
  }
  get links() {
    return [...this.bonds.values()]
  }
  neighbours(board: string) {
    return this.links.flatMap(({ a, b, reached }) => (a === board ? [{ board: b, reached }] : b === board ? [{ board: a, reached }] : []))
  }
  /** How two boards of one channel would hear each other from there, null when they share none. */
  pairAt(a: string, b: string, metres: number): { level: number; far: boolean } | null {
    const mhz = this.nodes.get(a)?.mhz
    if (!mhz || mhz !== this.nodes.get(b)?.mhz) return null
    const level = levelAt(PAN_PHY.dbm, metres, mhz)
    return { level, far: lossAt(level, PAN_PHY.needs) > HOPELESS }
  }
  /** What a Thread node is, by its short address: a router's has no child number in its last nine bits, a child's begins as its parent's. */
  threadRole(board: string): ThreadRole | null {
    const node = this.nodes.get(board)
    if (!node?.thread) return null
    if (node.short >= NO_ADDRESS) return { role: "joining" }
    if (!(node.short & CHILD_BITS)) return { role: "router", parent: null }
    return { role: "child", parent: this.find(node, (o) => o.short === (node.short & ROUTER_BITS)) }
  }
  private find(from: PanNode, is: (node: PanNode) => boolean) {
    return [...this.nodes].find(([, o]) => o !== from && o.mhz === from.mhz && o.pan === from.pan && is(o))?.[0] ?? null
  }
  private take(m: PanMessage) {
    if (m.t === "pan-tuned") this.tuned(m.board, m.tuning)
    else if (m.t === "pan-frame") this.passed(m.board, m.frame, m.missed)
  }
  private tuned(board: string, tuning: PanTuning | null) {
    clearTimeout(this.leaving.get(board))
    this.leaving.delete(board)
    if (tuning) this.moved(board, tuning)
    else if (this.nodes.has(board)) this.leaving.set(board, setTimeout(() => this.moved(board, null), AWAY_MS))
  }
  private moved(board: string, tuning: PanTuning | null) {
    const before = this.nodes.get(board)
    if (!tuning) this.nodes.delete(board)
    else this.nodes.set(board, { ...tuning, channel: panChannel(tuning.mhz), thread: !!before?.thread && before.pan === tuning.pan })
    if (!tuning || before?.mhz !== tuning.mhz || before.pan !== tuning.pan) for (const [key, { a, b }] of this.bonds) if (a === board || b === board) this.bonds.delete(key)
    this.onChange()
  }
  private passed(board: string, frame: Uint8Array, missed: string[]) {
    const node = this.nodes.get(board)
    if (!node) return
    if (!node.thread && carriesMle(frame)) {
      node.thread = true
      this.onChange()
    }
    const to = destinationOf(frame)
    if (!to) return
    const other = this.find(node, (o) => (to.short === null ? o.long === to.long : to.short < NO_ADDRESS && o.short === to.short))
    if (!other) return
    const [a, b] = [board, other].sort()
    const reached = !missed.includes(other)
    if (this.bonds.get(`${a}/${b}`)?.reached === reached) return
    this.bonds.set(`${a}/${b}`, { a, b, reached })
    this.onChange()
  }
}
