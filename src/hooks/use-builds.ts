import * as React from "react"
import { toast } from "sonner"
import type { JobProgress } from "emul-shared/jobs"
import type { BuildRecord } from "@/debug/sources"
import { fetchFirmware, fetchFullFirmware, fetchText, waitForJob, type JobStatus } from "@/project/api"
import { debugSourceText } from "@/project/debug-image"
import { meterDownload } from "@/project/download-meter"
import { buildKey, forgetBuild, pendingBuild, rememberBuild, type PendingBuild } from "@/project/pending-builds"
import { getMeta } from "@/schematic/registry"
import type { PlacedObject } from "@/schematic/types"
import { useEvent } from "./use-event"

export type BuildProgress = { building?: JobProgress; percent?: number; detail?: string }

export type BuildOutcome = { job: JobStatus; log: string; ok: boolean; flashed: boolean }

export type Builds = {
  progress: ReadonlyMap<string, BuildProgress>
  run: (board: string, job: string, record: PendingBuild["record"]) => Promise<BuildOutcome>
  cancel: (board: string) => void
  ours: (job: string) => boolean
}

const NONE: ReadonlyMap<string, BuildProgress> = new Map()

const needsLines = (b: PlacedObject | undefined) => !!b?.debug?.breakpoints?.some((p) => p.enabled && p.kind !== "address")

export function useBuilds(project: string | undefined, shared: boolean, boards: readonly PlacedObject[], flash: (id: string, name: string, bytes: Uint8Array, record: BuildRecord, debugFrom: string) => boolean): Builds {
  const [progress, setProgress] = React.useState<ReadonlyMap<string, BuildProgress>>(() => new Map())
  const running = React.useRef(new Map<string, AbortController>())
  const [started] = React.useState(() => new Set<string>())
  const present = useEvent((key: string, id: string) => project && key === buildKey(project, id) ? boards.find((b) => b.id === id) : undefined)

  const put = React.useCallback((id: string, p: BuildProgress | null) => {
    setProgress((had) => {
      const old = had.get(id)
      if (!!old === !!p && old?.percent === p?.percent && old?.detail === p?.detail && old?.building?.stage === p?.building?.stage && old?.building?.percent === p?.building?.percent) return had
      const next = new Map(had)
      if (p) next.set(id, p)
      else next.delete(id)
      return next
    })
  }, [])

  const cancel = useEvent((id: string) => {
    if (!project) return
    const key = buildKey(project, id)
    forgetBuild(key)
    running.current.get(key)?.abort(new DOMException("Cancelled", "AbortError"))
    running.current.delete(key)
    put(key, null)
  })

  const run = useEvent(async (id: string, jobId: string, record: PendingBuild["record"]): Promise<BuildOutcome> => {
    const key = buildKey(project ?? "", id)
    running.current.get(key)?.abort(new DOMException("Replaced by a newer build", "AbortError"))
    const stop = new AbortController()
    const { signal } = stop
    running.current.set(key, stop)
    started.add(jobId)
    if (pendingBuild(key)?.job !== jobId) rememberBuild(key, { job: jobId, record, at: Date.now() })
    put(key, {})
    const meter = meterDownload((r) => running.current.get(key) === stop && put(key, r))
    toast.dismiss(`build-${key}`)
    try {
      const job = await waitForJob(jobId, signal, undefined, (building) => running.current.get(key) === stop && put(key, { building }))
      const logFile = job.artifacts.find((a) => a.name === "build.log")
      const log = logFile ? fetchText(jobId, logFile, signal).catch(() => "") : ""
      let flashed = false
      const ok = !!job.result?.ok && job.artifacts.some((a) => a.name === "firmware.elf")
      if (ok) {
        const options = { signal, onProgress: meter.onProgress }
        const { bytes, slim } = needsLines(present(key, id)) ? { bytes: await fetchFullFirmware(jobId, job, options), slim: false } : await fetchFirmware(jobId, job, options)
        meter.stop()
        signal.throwIfAborted()
        const board = present(key, id)
        if (!board) return { job, log: await log, ok, flashed }
        flashed = !!record.chip && getMeta(board.def)?.chip === record.chip && flash(id, "firmware.elf", bytes, record, slim ? debugSourceText({ kind: "job", id: jobId }) : "")
      }
      forgetBuild(key, jobId)
      return { job, log: await log, ok, flashed }
    } catch (e) {
      if (signal.aborted) throw e
      if ((e as { status?: number }).status === 404) forgetBuild(key, jobId)
      else {
        const board = present(key, id)
        if (board) toast.error(`${board.props?.ref || "The board"} not programmed`, { id: `build-${key}`, description: `The firmware did not download: ${(e as Error).message}`, action: { label: "Retry", onClick: () => resume(board) }, duration: Infinity })
      }
      throw e
    } finally {
      meter.stop()
      if (running.current.get(key) === stop) {
        running.current.delete(key)
        put(key, null)
      }
    }
  })

  const resume = useEvent((board: PlacedObject) => {
    if (!project) return
    const key = buildKey(project, board.id)
    const build = pendingBuild(key)
    if (!build || running.current.has(key)) return
    const name = board.props?.ref || "The board"
    const notice = toast.loading(`${name}: downloading the firmware you compiled…`, { description: "Progress is in the code panel, under Output." })
    run(board.id, build.job, build.record).finally(() => toast.dismiss(notice)).then(
      ({ ok, flashed }) => {
        if (flashed) toast.success(`${name} programmed`, { description: "The firmware you compiled earlier has finished downloading." })
        else if (!ok) toast.error(`${name} not programmed`, { description: "The build you started earlier failed. Compile again to see why." })
      },
      () => {},
    )
  })

  const ids = boards.map((b) => b.id).join("\n")
  React.useEffect(() => {
    for (const b of boards) resume(b)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, ids, resume])

  React.useEffect(() => {
    const all = running.current
    return () => {
      for (const stop of all.values()) stop.abort(new DOMException("Closed", "AbortError"))
      all.clear()
    }
  }, [])

  const ours = React.useCallback((job: string) => !shared || started.has(job), [shared, started])
  const here = React.useMemo(() => {
    const prefix = project ? buildKey(project, "") : null
    const mine = prefix === null ? [] : [...progress].filter(([key]) => key.startsWith(prefix))
    return mine.length ? new Map(mine.map(([key, p]) => [key.slice(prefix!.length), p])) : NONE
  }, [project, progress])

  return { progress: here, run, cancel, ours }
}
