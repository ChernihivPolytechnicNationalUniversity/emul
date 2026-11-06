import type { HidLayout } from "@/usb/hid-report"

/**
 * A HID function of a board's own USB as the PC holds it: the reports the device sent on its
 * interrupt IN endpoint, the output reports the PC sent it (the lock keys' LEDs), and notes (the
 * device came or went). The loop keeps an outbox per function and hands over what is new with each
 * snapshot, as for serial ports; the page decodes the reports with the function's layout.
 */
export type HidChunk = {
  /** Simulated seconds the report crossed the bus. */
  t: number
  dir: "in" | "out" | "note"
  bytes: number[]
  note?: string
}

/** Reports waiting for the next snapshot, by HID function id (`board:part:hidN`). */
export type HidDelta = Record<string, HidChunk[]>

/** A HID function in the snapshot: which device, what it is, and the report layout to decode it by. */
export type HidStatus = {
  board: string
  fn: number
  present: boolean
  product: string | null
  manufacturer: string | null
  vid: number
  pid: number
  /** "keyboard", "mouse", "consumer control", "vendor HID"… */
  usage: string
  layout: HidLayout | null
  /** The interface has an interrupt OUT endpoint (else output reports go by SET_REPORT on EP0). */
  outEndpoint: boolean
  /** The PC's lock keys (one state for the machine): what a keyboard's LEDs are told. */
  locks: HidLocks
}

export type HidLocks = { num: boolean; caps: boolean; scroll: boolean }

/** Unread reports kept for a page that stopped draining: a keyboard at 1 kHz fills this in ~4 s, then the oldest go. */
const OUTBOX_MAX = 4096

export class HidOutbox {
  private chunks: HidChunk[] = []

  push(c: HidChunk) {
    if (this.chunks.length >= OUTBOX_MAX) this.chunks.shift()
    this.chunks.push(c)
  }

  drain(): HidChunk[] {
    const out = this.chunks
    this.chunks = []
    return out
  }

  get size() {
    return this.chunks.length
  }
}

export const hidId = (board: string, part: string, fn: number) => `${board}:${part}:hid${fn}`
