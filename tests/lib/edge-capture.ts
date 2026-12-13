import type { EdgeSource } from "@/components/logic/frame-log"
import type { EdgeSeries } from "@/sim/protocols"
import { encodeFrame, uartFormat, type Edge } from "@/sim/uart-frame"

/** A capture of fixed edges per channel, revealed up to `end` as a running analyser has them. */
export class Capture implements EdgeSource {
  end = 0
  readonly lines: Record<string, Edge[]>
  constructor(lines: Record<string, Edge[]>) {
    this.lines = lines
  }
  edges(id: string): EdgeSeries | null {
    const all = this.lines[id]
    if (!all) return null
    const seen = all.filter((e) => e.time <= this.end)
    return { times: Float64Array.from(seen.map((e) => e.time)), levels: Uint8Array.from(seen.map((e) => (e.level ? 1 : 0))), count: seen.length, last: seen.length ? seen[seen.length - 1].level : true }
  }
}

/** A UART line carrying text bursts: [start time, text], 8N1. */
export function uartLine(baud: number, bursts: [number, string][]): Edge[] {
  const fmt = uartFormat(baud)
  const edges: Edge[] = []
  for (const [at, text] of bursts) [...text].forEach((ch, i) => edges.push(...encodeFrame(ch.charCodeAt(0), at + (i * 10) / baud, fmt)))
  return edges
}

/** An I²C bus at 100 kHz: each transaction a START, its bytes with their ACK (true) or NACK, and a STOP. */
export function i2cBus(transactions: { at: number; bytes: [number, boolean][]; stop?: boolean }[]) {
  const sda: Edge[] = []
  const scl: Edge[] = []
  const T = 10e-6
  let s = true
  let c = true
  const setSda = (t: number, v: boolean) => {
    if (v !== s) sda.push({ time: t, level: (s = v) })
  }
  const setScl = (t: number, v: boolean) => {
    if (v !== c) scl.push({ time: t, level: (c = v) })
  }
  for (const tr of transactions) {
    let t = tr.at
    setSda(t, true)
    setScl((t += T / 4), true)
    setSda((t += T / 4), false)
    setScl((t += T / 4), false)
    for (const [byte, ack] of tr.bytes) {
      for (let b = 7; b >= -1; b--) {
        const bit = b >= 0 ? ((byte >> b) & 1) === 1 : !ack
        setSda((t += T / 4), bit)
        setScl((t += T / 4), true)
        setScl((t += T / 2), false)
      }
    }
    if (tr.stop !== false) {
      setSda((t += T / 4), false)
      setScl((t += T / 4), true)
      setSda((t += T / 4), true)
    }
  }
  return { sda, scl }
}
