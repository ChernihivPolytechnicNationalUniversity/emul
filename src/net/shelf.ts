export type SharedFile = { name: string; data: Uint8Array }
export type Received = { n: number; at: number; how: "HTTP" | "HTTPS" | "FTP"; what: string; file: SharedFile | null; text: string | null }

const MAX_RECEIVED = 50
const MAX_TEXT = 4096
const MAX_KEPT = 16 * 1024 * 1024
const GREETING: SharedFile = { name: "hello.txt", data: new TextEncoder().encode("Hello from the bench!\n") }

export const cleanName = (path: string): string | null => {
  const parts: string[] = []
  for (const p of path.replaceAll("\\", "/").split("/")) {
    if (p === "..") parts.pop()
    else if (p && p !== ".") parts.push(p)
  }
  const name = parts.join("/")
  return name.length <= 128 && ![...name].some((c) => c < " " || c === "\x7f") ? name : null
}
export function readable(data: Uint8Array): string | null {
  if (data.length > MAX_TEXT) return null
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(data)
    return [...text].some((c) => c < " " && !"\t\r\n".includes(c)) ? null : text
  } catch {
    return null
  }
}

export class Shelf {
  private shared: readonly SharedFile[] = []
  private readonly uploaded = new Map<string, SharedFile>()
  private count = 0
  received: Received[] = []
  onChange: () => void = () => {}

  share(files: readonly SharedFile[]) {
    this.shared = files
  }
  get files(): SharedFile[] {
    const all = new Map([GREETING, ...this.shared].map((f) => [f.name, f]))
    for (const [name, f] of this.uploaded) all.set(name, f)
    return [...all.values()].sort((a, b) => a.name.localeCompare(b.name))
  }
  find(name: string) {
    return this.uploaded.get(name) ?? [...this.shared, GREETING].find((f) => f.name === name) ?? null
  }
  put(how: Received["how"], name: string, data: Uint8Array): boolean {
    const others = [...this.uploaded.values()].reduce((n, f) => n + (f.name === name ? 0 : f.data.length), 0)
    if (others + data.length > MAX_KEPT) return false
    const file = { name, data: data.slice() }
    this.uploaded.set(name, file)
    this.note(how, name, data, file)
    return true
  }
  drop(name: string): boolean {
    const gone = this.uploaded.delete(name)
    if (gone) this.onChange()
    return gone
  }
  note(how: Received["how"], what: string, data: Uint8Array, file: SharedFile | null = null) {
    this.received = [...this.received, { n: ++this.count, at: Date.now(), how, what, file, text: readable(data) }].slice(-MAX_RECEIVED)
    this.onChange()
  }
}
