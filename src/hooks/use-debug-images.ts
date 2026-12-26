import * as React from "react"
import { isWithoutDebug } from "emul-shared/elf"
import { base64ToBytes, bytesToBase64 } from "@/lib/bytes"
import { fetchDebugImage, parseDebugSource } from "@/project/debug-image"
import { meterDownload, type DownloadReading } from "@/project/download-meter"
import type { PlacedObject } from "@/schematic/types"
import { useEvent } from "./use-event"

export type DebugImageState = ({ loading: true } & DownloadReading) | { loading: false; gone: boolean; retry: () => void }

type Running = { key: string; stop: AbortController }

export function useDebugImages(boards: readonly PlacedObject[], codeOpen: boolean, ours: (job: string) => boolean, attach: (id: string, from: string, to: string) => void): ReadonlyMap<string, DebugImageState> {
  const [states, setStates] = React.useState<ReadonlyMap<string, DebugImageState>>(() => new Map())
  const running = React.useRef(new Map<string, Running>())

  const put = (id: string, state: DebugImageState | null) =>
    setStates((had) => {
      const old = had.get(id)
      if (!old && !state) return had
      if (old?.loading && state?.loading && old.percent === state.percent && old.detail === state.detail) return had
      const next = new Map(had)
      if (state) next.set(id, state)
      else next.delete(id)
      return next
    })

  const start = useEvent((board: PlacedObject, key: string) => {
    const source = parseDebugSource(board.props?.firmwareDebug)
    const slim = board.props?.firmwareData
    if (!source || !slim) return
    const stop = new AbortController()
    const mine = () => running.current.get(board.id)?.stop === stop
    running.current.set(board.id, { key, stop })
    put(board.id, { loading: true, percent: 0, detail: "" })
    const meter = meterDownload((r) => mine() && put(board.id, { loading: true, ...r }))
    fetchDebugImage(source, { signal: stop.signal, onProgress: meter.onProgress }).finally(meter.stop).then(
      (full) => {
        if (!mine()) return
        if (!isWithoutDebug(base64ToBytes(slim), full)) return put(board.id, { loading: false, gone: true, retry: () => {} })
        put(board.id, null)
        attach(board.id, slim, bytesToBase64(full))
      },
      (e: unknown) => {
        if (mine()) put(board.id, { loading: false, gone: (e as { status?: number }).status === 404, retry: () => start(board, key) })
      },
    )
  })

  React.useEffect(() => {
    const wanted = new Map<string, { board: PlacedObject; key: string }>()
    for (const board of boards) {
      const source = parseDebugSource(board.props?.firmwareDebug)
      const slim = board.props?.firmwareData
      if (source && slim && (source.kind === "job" ? ours(source.id) : codeOpen)) wanted.set(board.id, { board, key: `${board.props!.firmwareDebug}\n${slim}` })
    }
    for (const [id, r] of running.current) {
      if (wanted.get(id)?.key === r.key) continue
      r.stop.abort()
      running.current.delete(id)
      put(id, null)
    }
    for (const [id, { board, key }] of wanted) if (!running.current.has(id)) start(board, key)
  }, [boards, codeOpen, ours, start])

  React.useEffect(() => {
    const all = running.current
    return () => {
      for (const r of all.values()) r.stop.abort()
      all.clear()
    }
  }, [])

  return states
}
