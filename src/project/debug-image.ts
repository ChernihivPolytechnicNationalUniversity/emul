import { fetchFullFirmware, getJob } from "./api"
import { persistently, type Progress } from "./download"
import { prebuiltImage } from "./prebuilt"

export type DebugSource = { kind: "job"; id: string } | { kind: "example"; id: string; ref: string }

export const debugSourceText = (s: DebugSource) => (s.kind === "job" ? `job:${s.id}` : `example:${s.id}/${s.ref}`)

export function parseDebugSource(text: string | undefined): DebugSource | null {
  const job = /^job:([\w-]+)$/.exec(text ?? "")
  if (job) return { kind: "job", id: job[1]! }
  const example = /^example:([\w-]+)\/([\w-]+)$/.exec(text ?? "")
  return example ? { kind: "example", id: example[1]!, ref: example[2]! } : null
}

export async function fetchDebugImage(source: DebugSource, options: { signal?: AbortSignal; onProgress?: (p: Progress) => void }): Promise<Uint8Array> {
  if (source.kind === "example") return prebuiltImage(source.id, source.ref, options)
  return fetchFullFirmware(source.id, await persistently(() => getJob(source.id, options.signal), options.signal), options)
}
