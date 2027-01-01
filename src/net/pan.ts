import type { Phy, Space } from "./medium"

/** Whom a radio tells in its acknowledgements that data is waiting: everyone or no one, or the sources its table names. */
export type PanPending = { always: boolean | null; commandsOnly: boolean; short: number[]; long: string[] }
/** What a radio listens to: the carrier in MHz, its network and its two addresses. */
export type PanTuning = { mhz: number; pan: number; short: number; long: string; everything: boolean; pending: PanPending }
export type PanMessage =
  | { t: "pan-hello"; board: string }
  | { t: "pan-tuned"; board: string; tuning: PanTuning | null }
  | { t: "pan-frame"; board: string; mhz: number; frame: Uint8Array; missed: string[] }

export interface PanRadio {
  readonly tuning: PanTuning | null
  receive(frame: Uint8Array, rssi: number): void
  onTransmit: (frame: Uint8Array, mhz: number) => void
  onTune: () => void
  /** What a radio in reach that takes the frame says of data waiting for its sender, null when there is none to acknowledge it. */
  acknowledged: (frame: Uint8Array, mhz: number) => { pending: boolean } | null
}

const BROADCAST = 0xffff
/** 10 dBm is assumed; the sensitivity is the one Bouffalo's OpenThread examples give (openthread-core-proj-config.h). */
export const PAN_PHY: Phy = { dbm: 10, needs: -105, widthMhz: 2 }
const ADDRESS_BYTES = [0, 0, 2, 8]
const COMMAND = 3
const COMPRESSED = 1 << 6
const SEQUENCE_LEFT_OUT = 1 << 8
const PENDING = 1 << 4
const ACKNOWLEDGES = 2
export const VERSION_2015 = 2
export type PanAddress = { short: number | null; long: string | null }
type Header = { version: number; sequence: number | null; network: number | null; to: PanAddress | null; from: PanAddress | null; fromBytes: Uint8Array; fromMode: number }
const hex = (bytes: Uint8Array) => Array.from(bytes, (v) => v.toString(16).padStart(2, "0")).join("")
const addressOf = (b: Uint8Array): PanAddress | null => (b.length === 2 ? { short: b[0] | (b[1] << 8), long: null } : b.length === 8 ? { short: null, long: hex(b) } : null)

/** Which networks a frame names (IEEE 802.15.4-2020, 7.2.2.6 and table 7-2; the versions before 2015 leave out only the second of two). */
function named(version: number, to: number, from: number, compressed: boolean): [destination: boolean, source: boolean] {
  if (version !== VERSION_2015) return [to > 0, from > 0 && !(to > 0 && compressed)]
  if (!to) return from ? [false, !compressed] : [compressed, false]
  if (!from) return [!compressed, false]
  return to === 3 && from === 3 ? [!compressed, false] : [true, !compressed]
}
/** The addressing fields of a frame; null when it ends before them. */
export function headerOf(frame: Uint8Array): Header | null {
  const control = frame[0] | (frame[1] << 8)
  const [toMode, version, fromMode] = [10, 12, 14].map((at) => (control >> at) & 3)
  const bare = version === VERSION_2015 && (control & SEQUENCE_LEFT_OUT) !== 0
  const [destination, source] = named(version, toMode, fromMode, (control & COMPRESSED) !== 0)
  let at = bare ? 2 : 3
  const take = (bytes: number) => frame.subarray(at, (at += bytes))
  const network = take(destination ? 2 : 0)
  const to = take(ADDRESS_BYTES[toMode])
  const own = take(source ? 2 : 0)
  const fromBytes = take(ADDRESS_BYTES[fromMode])
  if (at > frame.length) return null
  const place = network.length ? network : own
  return { version, sequence: bare ? null : frame[2], network: place.length ? place[0] | (place[1] << 8) : null, to: addressOf(to), from: addressOf(fromBytes), fromBytes, fromMode }
}
/** Where the frame goes (IEEE 802.15.4-2020, 7.2); the network is null when the frame leaves it out. */
export function destinationOf(frame: Uint8Array): { pan: number | null; short: number | null; long: string | null } | null {
  const header = headerOf(frame)
  return header?.to ? { pan: header.network, ...header.to } : null
}
/** Whether a radio's acknowledgement of a frame says that data is waiting for its sender. */
export function waits({ always, commandsOnly, short, long }: PanPending, frame: Uint8Array): boolean {
  if (always !== null) return always
  if (commandsOnly && (frame[0] & 7) !== COMMAND) return false
  const from = headerOf(frame)?.from
  return !!from && (from.short === null ? long.includes(from.long!) : short.includes(from.short))
}
/** The acknowledgement of a frame: the immediate one, or the enhanced one a frame of the 2015 version gets (IEEE 802.15.4-2020, 7.3.3; with the fields ot_radio.c of the Bouffalo SDK gives it). */
export function acknowledgement(frame: Uint8Array, pending: boolean): Uint8Array {
  const control = ACKNOWLEDGES | (pending ? PENDING : 0)
  const header = headerOf(frame)
  if (header?.version !== VERSION_2015) return Uint8Array.of(control, 0, frame[2])
  const { sequence, network, fromBytes, fromMode } = header
  const place = fromBytes.length && network !== null ? [network & 255, network >> 8] : []
  return Uint8Array.of(control, (sequence === null ? 1 : 0) | (fromMode << 2) | (VERSION_2015 << 4), ...(sequence === null ? [] : [sequence]), ...place, ...fromBytes)
}
export function takes(tuning: PanTuning, frame: Uint8Array): boolean {
  if (tuning.everything) return true
  const to = destinationOf(frame)
  if (!to) return true
  if (to.pan !== null && to.pan !== BROADCAST && to.pan !== tuning.pan) return false
  return to.short === null ? to.long === tuning.long : to.short === BROADCAST || to.short === tuning.short
}

export function openPan(air: string): BroadcastChannel {
  const line = new BroadcastChannel(`${air}/802.15.4`)
  ;(line as { unref?: () => void }).unref?.()
  return line
}

/** The air of IEEE 802.15.4 between the boards of one page. */
export class BoardPan {
  private readonly board: string
  private readonly line: BroadcastChannel
  private readonly radio: PanRadio
  private readonly others = new Map<string, PanTuning>()
  private readonly space: Space
  private missed: string[] = []
  private told = ""

  constructor(board: string, line: BroadcastChannel, radio: PanRadio, space: Space) {
    this.space = space
    this.board = board
    this.radio = radio
    this.line = line
    this.line.onmessage = (e) => this.take(e.data as PanMessage)
    radio.onTransmit = (frame, mhz) => {
      this.missed = [...this.others.keys()].filter((other) => !space.carries(other, PAN_PHY, mhz))
      this.post({ t: "pan-frame", board, mhz, frame, missed: this.missed })
    }
    radio.onTune = () => this.tell()
    radio.acknowledged = (frame, mhz) => {
      const taker = [...this.others].find(([other, o]) => o.mhz === mhz && takes({ ...o, everything: false }, frame) && !this.missed.includes(other) && space.carries(other, PAN_PHY, mhz))
      return taker ? { pending: waits(taker[1].pending, frame) } : null
    }
    this.post({ t: "pan-hello", board })
    this.tell()
  }
  close() {
    this.post({ t: "pan-tuned", board: this.board, tuning: null })
    this.line.close()
    this.radio.onTransmit = () => {}
    this.radio.onTune = () => {}
    this.radio.acknowledged = () => null
  }
  private post(message: PanMessage) {
    this.line.postMessage(message)
  }
  private tell() {
    const { tuning } = this.radio
    const now = JSON.stringify(tuning)
    if (now === this.told) return
    this.told = now
    this.post({ t: "pan-tuned", board: this.board, tuning })
  }
  private take(m: PanMessage) {
    if (m.board === this.board) return
    if (m.t === "pan-hello") {
      this.told = ""
      this.tell()
    } else if (m.t === "pan-tuned") {
      if (m.tuning) this.others.set(m.board, m.tuning)
      else this.others.delete(m.board)
    } else {
      const { tuning } = this.radio
      if (tuning?.mhz === m.mhz && !m.missed.includes(this.board) && takes(tuning, m.frame)) this.radio.receive(m.frame, this.space.level(m.board, PAN_PHY, m.mhz))
    }
  }
}
