import { Readable } from "node:stream"
import { createGunzip } from "node:zlib"

export const ARDUINO_INDEX = "https://downloads.arduino.cc/libraries/library_index.json.gz"

export type ArduinoRelease = {
  name: string
  version: string
  sentence?: string
  architectures?: string[]
  providesIncludes?: string[]
  repository?: string
  dependencies?: { name: string; version?: string }[]
  url: string
  size: number
  checksum: string
}

const QUOTE = 34
const ESCAPE = 92
const OPEN = 123
const CLOSE = 125

/** Reads the index one release at a time: whole, it takes hundreds of megabytes to parse. */
export async function* releasesIn(source: AsyncIterable<Buffer>): AsyncGenerator<ArduinoRelease> {
  let depth = 0
  let quoted = false
  let escaped = false
  let parts: Buffer[] = []
  for await (const chunk of source) {
    let from = depth >= 2 ? 0 : -1
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i]
      if (quoted) {
        if (escaped) escaped = false
        else if (c === ESCAPE) escaped = true
        else if (c === QUOTE) quoted = false
      } else if (c === QUOTE) quoted = true
      else if (c === OPEN) {
        if (++depth === 2) from = i
      } else if (c === CLOSE && depth-- === 2) {
        parts.push(chunk.subarray(from, i + 1))
        yield JSON.parse(Buffer.concat(parts).toString("utf8")) as ArduinoRelease
        parts = []
        from = -1
      }
    }
    if (from >= 0) parts.push(Buffer.from(chunk.subarray(from)))
  }
}

export async function* arduinoReleases(): AsyncGenerator<ArduinoRelease> {
  const res = await fetch(ARDUINO_INDEX, { signal: AbortSignal.timeout(120_000) })
  if (!res.ok || !res.body) throw new Error(`the Arduino library index answered ${res.status}`)
  yield* releasesIn(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]).pipe(createGunzip()))
}

const numbers = (version: string) => version.split(/[-+]/)[0]!.split(".").map((n) => Number.parseInt(n, 10) || 0)
export function compareVersions(a: string, b: string): number {
  const [x, y] = [numbers(a), numbers(b)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d) return d
  }
  return Number(b.includes("-")) - Number(a.includes("-"))
}
