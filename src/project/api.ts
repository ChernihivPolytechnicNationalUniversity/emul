import type { BuildOptions, SourceFile, Target } from "emul-shared/source"
import type { JobProgress } from "emul-shared/jobs"
import type { Catalogue, LibraryHit, LibraryPick } from "emul-shared/libraries"
import type { SynthOptions } from "emul-shared/hdl"
import { HttpError, download, downloadResuming, gunzip, pause, persistently, type Progress } from "./download"
import { browserParts } from "./download-store"

/**
 * The build service, as the site sees it: `POST /api/jobs` with the project, then poll
 * `GET /api/jobs/:id` until the job leaves the queue. Files come back as presigned URLs on
 * the object store; the browser downloads them from there, not through the API.
 */

export type JobArtifact = { name: string; size: number; contentType: string; url: string }

export type JobStatus = {
  id: string
  state: string
  progress?: JobProgress | null
  /** Null while the job is queued or running. */
  result: { ok: boolean; error: string | null; finishedAt: string; durationMs: number } | null
  artifacts: JobArtifact[]
  /** Set when the service itself failed on the job (no result then). */
  error: string | null
}

async function readError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string }
    if (body.error) return body.error
  } catch {
    // Not JSON: the status line is all there is.
  }
  return `${res.status} ${res.statusText}`
}

export async function submitBuild(target: Target, files: SourceFile[], options: BuildOptions = {}): Promise<string> {
  const res = await fetch("/api/jobs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "build", target, files, options }),
  })
  if (!res.ok) throw new Error(await readError(res))
  const body = (await res.json()) as { id: string }
  return body.id
}

export async function submitSynth(files: SourceFile[], options: SynthOptions = {}): Promise<string> {
  const res = await fetch("/api/jobs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "synth", files, options }),
  })
  if (!res.ok) throw new Error(await readError(res))
  const body = (await res.json()) as { id: string }
  return body.id
}

export async function searchLibraries(catalogue: Catalogue, query: string, target: Target, signal?: AbortSignal): Promise<LibraryHit[]> {
  const res = await fetch(`/api/libraries/${catalogue}?${new URLSearchParams({ q: query, target })}`, { signal })
  if (!res.ok) throw new Error(await readError(res))
  return ((await res.json()) as { hits: LibraryHit[] }).hits
}

/** A crate with the settings its chip needs, on a version that fits the libraries beside it (which may have to move too). */
export async function crateFor({ name, version }: LibraryPick, beside: LibraryPick[], target: Target): Promise<LibraryPick[]> {
  const res = await fetch(`/api/libraries/rust/${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version, target, beside: beside.filter((b) => b.name !== name && /^\d[\w.+-]*$/.test(b.version)).map((b) => ({ name: b.name, version: b.version })) }),
  })
  if (!res.ok) throw new Error(await readError(res))
  return ((await res.json()) as { picks: LibraryPick[] }).picks
}

const POLL_TIMEOUT_MS = 30_000

export async function getJob(id: string, signal?: AbortSignal): Promise<JobStatus> {
  const timeout = AbortSignal.timeout(POLL_TIMEOUT_MS)
  const res = await fetch(`/api/jobs/${encodeURIComponent(id)}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
  if (!res.ok) throw new HttpError(res.status, await readError(res))
  return (await res.json()) as JobStatus
}

const DONE = new Set(["completed", "failed"])

/** Resolves with the job's final status; `signal` aborts the wait (the job itself runs on). */
export async function waitForJob(id: string, signal?: AbortSignal, intervalMs = 1000, onProgress?: (progress: JobProgress) => void): Promise<JobStatus> {
  for (;;) {
    const job = await persistently(() => getJob(id, signal), signal)
    if (DONE.has(job.state)) return job
    if (job.progress) onProgress?.(job.progress)
    await pause(intervalMs, signal)
  }
}

type Fetching = { signal?: AbortSignal; onProgress?: (p: Progress) => void }

function urls(id: string, artifact: JobArtifact, signal?: AbortSignal): () => Promise<string> {
  let fresh: string | null = artifact.url
  return async () => {
    const url = fresh ?? (await getJob(id, signal)).artifacts.find((a) => a.name === artifact.name)?.url
    fresh = null
    if (!url) throw new HttpError(404, `${artifact.name} is gone`)
    return url
  }
}

async function fetchArtifact(id: string, artifact: JobArtifact, options: Fetching = {}): Promise<Uint8Array> {
  const urlOf = urls(id, artifact, options.signal)
  if (!artifact.name.endsWith(".gz")) return persistently(async () => download(await urlOf(), { ...options, total: artifact.size }), options.signal)
  return gunzip(await downloadResuming(urlOf, { ...options, key: `${id}/${artifact.name}`, total: artifact.size, store: browserParts }))
}

export async function fetchFirmware(id: string, job: JobStatus, options: Fetching = {}): Promise<{ bytes: Uint8Array; slim: boolean }> {
  const named = (name: string) => job.artifacts.find((a) => a.name === name)
  const run = named("firmware.run.elf.gz")
  if (run) return { bytes: await fetchArtifact(id, run, options), slim: true }
  return { bytes: await fetchFullFirmware(id, job, options), slim: false }
}

export async function fetchFullFirmware(id: string, job: JobStatus, options: Fetching = {}): Promise<Uint8Array> {
  const elf = job.artifacts.find((a) => a.name === "firmware.elf.gz") ?? job.artifacts.find((a) => a.name === "firmware.elf")
  if (!elf) throw new HttpError(404, "firmware.elf is gone")
  return fetchArtifact(id, elf, options)
}

export async function fetchText(id: string, artifact: JobArtifact, signal?: AbortSignal): Promise<string> {
  return new TextDecoder().decode(await fetchArtifact(id, artifact, { signal }))
}
