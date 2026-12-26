export type Progress = { received: number; total: number }

export class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const STALL_MS = 30_000
const PAUSES_MS = [1_000, 2_000, 5_000, 10_000, 20_000, 30_000, 30_000]
const KEEP_EVERY = 128 * 1024

const refused = (e: unknown) => e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429

export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const over = (settle: () => void) => () => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", stop)
      globalThis.removeEventListener?.("online", go)
      settle()
    }
    const stop = over(() => reject(signal!.reason))
    const go = over(resolve)
    const timer = setTimeout(go, ms)
    signal?.addEventListener("abort", stop)
    globalThis.addEventListener?.("online", go)
  })
}

export async function persistently<T>(attempt: () => Promise<T>, signal?: AbortSignal, pauses: readonly number[] = PAUSES_MS, advanced: () => boolean = () => false): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await attempt()
    } catch (e) {
      if (signal?.aborted || refused(e)) throw e
      if (advanced()) n = 0
      if (n >= pauses.length) throw e
      await pause(pauses[n]!, signal)
    }
  }
}

async function read(url: string, from: number, signal: AbortSignal | undefined, stallMs: number, started: (resumed: boolean) => void, onChunk: (chunk: Uint8Array) => void): Promise<void> {
  const stalled = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const alive = () => {
    clearTimeout(timer)
    timer = setTimeout(() => stalled.abort(new Error("The connection stalled")), stallMs)
  }
  alive()
  try {
    const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, stalled.signal]) : stalled.signal, ...(from > 0 && { headers: { range: `bytes=${from}-` } }) })
    if (!res.ok) throw new HttpError(res.status, `${res.status} ${res.statusText}`.trim())
    started(from > 0 && res.status === 206)
    const reader = res.body!.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      alive()
      onChunk(value)
    }
  } finally {
    clearTimeout(timer)
  }
}

function joined(chunks: readonly Uint8Array[], size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    bytes.set(c, at)
    at += c.length
  }
  return bytes
}

export async function download(url: string, { signal, onProgress, total = 0, stallMs = STALL_MS }: { signal?: AbortSignal; onProgress?: (p: Progress) => void; total?: number; stallMs?: number } = {}): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let received = 0
  await read(url, 0, signal, stallMs, () => onProgress?.({ received, total }), (chunk) => {
    chunks.push(chunk)
    received += chunk.length
    onProgress?.({ received, total })
  })
  return joined(chunks, received)
}

export type PartStore = { get(key: string): Promise<Uint8Array | undefined>; put(key: string, bytes: Uint8Array): Promise<void>; drop(key: string): Promise<void> }

export type ResumeOptions = { key: string; total: number; store: PartStore; signal?: AbortSignal; onProgress?: (p: Progress) => void; stallMs?: number; pauses?: readonly number[] }

export async function downloadResuming(urlOf: () => Promise<string>, { key, total, store, signal, onProgress, stallMs = STALL_MS, pauses }: ResumeOptions): Promise<Uint8Array<ArrayBuffer>> {
  const kept = await store.get(key).catch(() => undefined)
  let chunks: Uint8Array[] = kept && kept.length <= total ? [kept] : []
  let received = chunks[0]?.length ?? 0
  let saved = received
  let best = received
  const keep = async () => {
    if (received <= saved) return
    saved = received
    chunks = [joined(chunks, received)]
    await store.put(key, chunks[0]!).catch(() => {})
  }
  const restart = () => {
    chunks = []
    received = 0
    saved = 0
  }
  onProgress?.({ received, total })
  await persistently(
    async () => {
      if (received === total) return
      try {
        await read(
          await urlOf(),
          received,
          signal,
          stallMs,
          (resumed) => {
            if (!resumed) restart()
          },
          (chunk) => {
            chunks.push(chunk)
            received += chunk.length
            onProgress?.({ received, total })
            if (received - saved >= KEEP_EVERY) void keep()
          },
        )
      } catch (e) {
        if (e instanceof HttpError && e.status === 416) {
          restart()
          throw new Error("The download starts over", { cause: e })
        }
        throw e
      } finally {
        await keep()
      }
      if (received === total) return
      if (received > total) restart()
      throw new Error("The download was cut short")
    },
    signal,
    pauses,
    () => {
      const more = received > best
      best = Math.max(best, received)
      return more
    },
  )
  await store.drop(key).catch(() => {})
  return joined(chunks, received)
}

export async function gunzip(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer())
}

export const percent = ({ received, total }: Progress) => (total > 0 ? Math.min(100, Math.floor((received / total) * 100)) : 0)
