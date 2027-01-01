import { ADVERT } from "./packet"
import { PHONE, type BleLine, type BleMessage } from "./air"
import { addressText, advertisedName } from "./names"
import type { PhoneAct, PhoneState } from "./phone"

const FORGET_MS = 10_000
const SWEEP_MS = 2000

export type Found = { name: string | null; address: string; open: boolean; level: number; at: number }

/** The page's side of the phone's Bluetooth: the boards it hears of, and what it knows of those it has connected to. */
export class Bluetooth {
  readonly found = new Map<string, Found>()
  readonly phones = new Map<string, PhoneState>()
  private readonly names = new Map<string, string | null>()
  private readonly line: BleLine
  private listening = false
  private sweep: ReturnType<typeof setInterval> | null = null
  onChange: () => void = () => {}

  constructor(line: BleLine) {
    this.line = line
    line.listen((m) => this.take(m))
  }
  close() {
    this.listen(false)
    this.line.close()
  }
  nameOf(board: string) {
    return this.names.get(board) ?? null
  }
  /** Whether the phone has heard of the board since the page opened. */
  met(board: string) {
    return this.names.has(board)
  }
  listen(on: boolean) {
    if (on === this.listening) return
    this.listening = on
    this.line.post({ t: "listen", who: PHONE, on })
    if (this.sweep) clearInterval(this.sweep)
    this.sweep = on ? setInterval(() => this.forget(), SWEEP_MS) : null
    if (on) for (const f of this.found.values()) f.at = performance.now()
  }
  private forget() {
    const old = [...this.found].filter(([, f]) => performance.now() - f.at > FORGET_MS)
    for (const [board] of old) this.found.delete(board)
    if (old.length) this.onChange()
  }
  call(board: string) {
    this.phones.set(board, { phase: "connecting", services: [], ask: null, secure: false, trouble: null })
    this.found.delete(board)
    this.line.post({ t: "call", board })
    this.onChange()
  }
  act(board: string, act: PhoneAct) {
    const state = this.phones.get(board)
    if (act.do === "leave" && (!state || state.phase === "closed" || state.phase === "connecting")) this.phones.delete(board)
    this.line.post({ t: "act", board, act })
    this.onChange()
  }
  /** Clears what went wrong last, once its owner has seen it. */
  forgive(board: string) {
    const state = this.phones.get(board)
    if (!state) return
    if (state.phase === "closed") this.phones.delete(board)
    else this.phones.set(board, { ...state, trouble: null })
    this.onChange()
  }
  private take(m: BleMessage) {
    if (m.t === "hello") {
      if (this.listening) this.line.post({ t: "listen", who: PHONE, on: true })
      return
    }
    if (m.t === "advert") {
      if (m.phone === null) return
      const before = this.found.get(m.board)
      const now = { name: advertisedName(m.pdu, m.answer), address: addressText(m.pdu.subarray(2, 8)), open: (m.pdu[0] & 15) === ADVERT.IND, level: m.phone, at: performance.now() }
      this.found.set(m.board, now)
      this.names.set(m.board, now.name)
      if (before?.name === now.name && before.open === now.open && before.level === now.level) return
    } else if (m.t === "phone") {
      if (m.state.phase === "closed" && !m.state.trouble) this.phones.delete(m.board)
      else this.phones.set(m.board, m.state)
    } else if (m.t === "gone") {
      const left = this.phones.delete(m.board)
      if (!this.found.delete(m.board) && !left) return
    } else return
    this.onChange()
  }
}
