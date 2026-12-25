/**
 * What the page and the bench have to say, kept until there is somewhere to send it. Imported by
 * code the workers load too, so nothing of React here; a worker has no one to report to.
 */
export type Attributes = Record<string, string>
export type Item =
  | { kind: "event"; name: string; attributes: Attributes; at: number }
  | { kind: "measurement"; type: string; values: Record<string, number>; context: Attributes; at: number }
  | { kind: "error"; error: Error; context: Attributes; at: number }
export type Sink = { push: (item: Item) => void; stop: () => void }

const MAX_WAITING = 300

let waiting: Item[] | null = typeof document === "undefined" ? null : []
let sink: Sink | null = null

export function connect(to: Sink) {
  sink = to
  for (const item of waiting ?? []) to.push(item)
  waiting = null
}

/** Forget what waits and send nothing more. */
export function drop() {
  waiting = null
  sink?.stop()
  sink = null
}

function push(item: Item) {
  if (sink) sink.push(item)
  else if (waiting && waiting.length < MAX_WAITING) waiting.push(item)
}

const text = (data: Record<string, string | number | boolean>): Attributes => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)]))

export function report(name: string, data: Record<string, string | number | boolean> = {}) {
  push({ kind: "event", name, attributes: text(data), at: Date.now() })
}

export function measure(type: string, values: Record<string, number>, context: Record<string, string | number | boolean> = {}) {
  push({ kind: "measurement", type, values, context: text(context), at: Date.now() })
}

const SAME_ERROR_AT_MOST = 3
const seen = new Map<string, number>()

/** Something of ours that broke, and where. The same failure is sent a few times a page, not once a frame. */
export function reportError(where: string, error: unknown) {
  const e = error instanceof Error ? error : new Error(String(error))
  const key = `${where}: ${e.name}: ${e.message}`
  const times = (seen.get(key) ?? 0) + 1
  seen.set(key, times)
  if (times <= SAME_ERROR_AT_MOST) push({ kind: "error", error: e, context: { where, stage: lastStage() }, at: Date.now() })
}

const reached = new Set<string>()

/** A stage of the page's load, once per page, in ms since the navigation began. */
export function stage(name: string, data: Record<string, string | number | boolean> = {}) {
  if (reached.has(name)) return
  reached.add(name)
  measure("load-stage", { ms: Math.round(performance.now()) }, { stage: name, visible: document.visibilityState === "visible", ...data })
}

export const lastStage = () => [...reached].at(-1) ?? "none"

/** Time one piece of the load (a part's file, an example's firmware). A failure is reported and thrown on. */
export async function timed<T>(what: string, name: string, work: () => Promise<T>): Promise<T> {
  const from = performance.now()
  let ok = false
  try {
    const result = await work()
    ok = true
    return result
  } finally {
    measure("load-piece", { ms: Math.round(performance.now() - from), at: Math.round(from) }, { what, name, ok })
  }
}
