import { runLabel } from "@/lib/runs"
import type { UsbLogLine } from "@/sim/loop"

/** A row of a board's USB log: a line of the host's, or a run's separator. */
export type UsbLogRow = UsbLogLine & { run?: boolean }

/** Rows kept per board. */
const MAX_ROWS = 10_000

/**
 * Each board's USB log on the page: the PC's kernel lines (`dmesg`) and every control transfer of
 * enumeration and the class requests (as usbmon would list them), kept across runs under separators.
 */
export class UsbLogStore {
  private logs = new Map<string, UsbLogRow[]>()
  version = 0

  push(delta: Record<string, UsbLogLine[]>) {
    for (const [board, lines] of Object.entries(delta)) {
      let rows = this.logs.get(board)
      if (!rows) this.logs.set(board, (rows = []))
      rows.push(...lines)
      if (rows.length > MAX_ROWS) rows.splice(0, rows.length - MAX_ROWS)
    }
    this.version++
  }

  rows(board: string): readonly UsbLogRow[] {
    return this.logs.get(board) ?? []
  }

  restart(run: number, at = new Date()) {
    const label = runLabel(run, at)
    for (const rows of this.logs.values()) rows.push({ t: 0, text: label, run: true })
    this.version++
  }

  clear(board?: string) {
    if (board === undefined) this.logs.clear()
    else this.logs.delete(board)
    this.version++
  }
}
