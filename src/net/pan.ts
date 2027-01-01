import type { Phy, Space } from "./medium"

/** What a radio listens to: the carrier in MHz, its network and its two addresses. */
export type PanTuning = { mhz: number; pan: number; short: number; long: string; everything: boolean }
export type PanMessage =
  | { t: "pan-hello"; board: string }
  | { t: "pan-tuned"; board: string; tuning: PanTuning | null }
  | { t: "pan-frame"; board: string; mhz: number; frame: Uint8Array; missed: string[] }

export interface PanRadio {
  readonly tuning: PanTuning | null
  receive(frame: Uint8Array, rssi: number): void
  onTransmit: (frame: Uint8Array, mhz: number) => void
  onTune: () => void
  /** Whether a radio in reach takes the frame and so acknowledges it. */
  acknowledged: (frame: Uint8Array, mhz: number) => boolean
}

const BROADCAST = 0xffff
/** 10 dBm is assumed; the sensitivity is the one Bouffalo's OpenThread examples give (openthread-core-proj-config.h). */
export const PAN_PHY: Phy = { dbm: 10, needs: -105, widthMhz: 2 }
const ADDRESS_BYTES = [0, 0, 2, 8]
const DATA_VERSION_2015 = 2
const hex = (bytes: Uint8Array) => Array.from(bytes, (v) => v.toString(16).padStart(2, "0")).join("")

/** Where the frame goes (IEEE 802.15.4-2020, 7.2). */
export function destinationOf(frame: Uint8Array): { pan: number; short: number | null; long: string | null } | null {
  const control = frame[0] | (frame[1] << 8)
  const mode = (control >> 10) & 3
  const size = ADDRESS_BYTES[mode]
  const at = ((control >> 12) & 3) === DATA_VERSION_2015 && control & 0x100 ? 2 : 3
  if (!size || frame.length < at + 2 + size) return null
  const pan = frame[at] | (frame[at + 1] << 8)
  const address = frame.subarray(at + 2, at + 2 + size)
  return size === 2 ? { pan, short: address[0] | (address[1] << 8), long: null } : { pan, short: null, long: hex(address) }
}
export function takes(tuning: PanTuning, frame: Uint8Array): boolean {
  if (tuning.everything) return true
  const to = destinationOf(frame)
  if (!to) return true
  if (to.pan !== BROADCAST && to.pan !== tuning.pan) return false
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
    radio.acknowledged = (frame, mhz) => [...this.others].some(([other, o]) => o.mhz === mhz && takes({ ...o, everything: false }, frame) && !this.missed.includes(other) && space.carries(other, PAN_PHY, mhz))
    this.post({ t: "pan-hello", board })
    this.tell()
  }
  close() {
    this.post({ t: "pan-tuned", board: this.board, tuning: null })
    this.line.close()
    this.radio.onTransmit = () => {}
    this.radio.onTune = () => {}
    this.radio.acknowledged = () => false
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
