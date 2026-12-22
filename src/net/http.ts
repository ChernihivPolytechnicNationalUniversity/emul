import type { Computer } from "./lan"

const TIMEOUT_MS = 10000
const MAX_BODY = 8 * 1024 * 1024
const HTTP_PORT = 80

export type HttpRequest = { method: string; url: string; headers?: Record<string, string>; body?: string }
export type HttpResponse = { status: number; reason: string; headers: Record<string, string>; body: Uint8Array }

export class HttpReader {
  private bytes = new Uint8Array(0)
  add(data: Uint8Array) {
    const all = new Uint8Array(this.bytes.length + data.length)
    all.set(this.bytes)
    all.set(data, this.bytes.length)
    this.bytes = all
  }
  get size() {
    return this.bytes.length
  }
  read(ended: boolean, headOnly: boolean): HttpResponse | null {
    const latin = new TextDecoder("latin1")
    const end = indexOf(this.bytes, "\r\n\r\n")
    if (end < 0) return null
    const [first, ...lines] = latin.decode(this.bytes.subarray(0, end)).split("\r\n")
    const status = /^HTTP\/1\.\d (\d{3}) ?(.*)$/.exec(first)
    if (!status) throw new Error("The device answered with something that is not HTTP.")
    const headers: Record<string, string> = {}
    for (const line of lines) {
      const colon = line.indexOf(":")
      if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim()
    }
    const code = Number(status[1])
    const rest = this.bytes.subarray(end + 4)
    const done = (body: Uint8Array): HttpResponse => ({ status: code, reason: status[2], headers, body: body.slice() })
    if (headOnly || code === 204 || code === 304) return done(new Uint8Array(0))
    if (headers["transfer-encoding"]?.toLowerCase().includes("chunked")) {
      const body = dechunk(rest)
      return body && done(body)
    }
    const length = /^\d+$/.test(headers["content-length"] ?? "") ? Number(headers["content-length"]) : null
    if (length === null) return ended ? done(rest) : null
    return rest.length >= length ? done(rest.subarray(0, length)) : null
  }
}

function indexOf(bytes: Uint8Array, text: string, from = 0) {
  outer: for (let i = from; i + text.length <= bytes.length; i++) {
    for (let k = 0; k < text.length; k++) if (bytes[i + k] !== text.charCodeAt(k)) continue outer
    return i
  }
  return -1
}
function dechunk(bytes: Uint8Array): Uint8Array | null {
  const parts: Uint8Array[] = []
  for (let at = 0; ; ) {
    const line = indexOf(bytes, "\r\n", at)
    if (line < 0) return null
    const size = parseInt(new TextDecoder("latin1").decode(bytes.subarray(at, line)), 16)
    if (Number.isNaN(size)) throw new Error("The device sent a broken chunked answer.")
    if (size === 0) break
    if (bytes.length < line + 2 + size + 2) return null
    parts.push(bytes.subarray(line + 2, line + 2 + size))
    at = line + 2 + size + 2
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

const safe = (text: string) => text.replace(/[\r\n]/g, "")

export async function fetchHttp(computer: Computer, request: HttpRequest): Promise<HttpResponse> {
  const target = new URL(request.url)
  if (target.protocol !== "http:") throw new Error("Only http:// addresses open here.")
  if (!computer.address) throw new Error("This computer has no address. Connect it to a router.")
  const ip = await computer.resolve(target.hostname)
  if (ip === null) throw new Error(`Nobody in this network is called “${target.hostname}”, and there is no internet here.`)
  return talk(computer, ip, target, request)
}

function talk(computer: Computer, ip: number, target: URL, { method, headers = {}, body }: HttpRequest): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const reader = new HttpReader()
    const connection = computer.connect(ip, target.port ? Number(target.port) : HTTP_PORT)
    const settle = (act: () => void) => {
      clearTimeout(timer)
      connection.onClose = () => {}
      connection.onData = () => {}
      connection.close()
      act()
    }
    const timer = setTimeout(() => settle(() => reject(new Error(`${target.hostname} did not answer in ${TIMEOUT_MS / 1000} s.`))), TIMEOUT_MS)
    const look = (ended: boolean) => {
      try {
        const response = reader.read(ended, method === "HEAD")
        if (response) settle(() => resolve(response))
        else if (ended) settle(() => reject(new Error("The device closed the connection before finishing its answer.")))
        else if (reader.size > MAX_BODY) settle(() => reject(new Error("The answer is too large.")))
      } catch (e) {
        settle(() => reject(e as Error))
      }
    }
    connection.onData = (data) => {
      reader.add(data)
      look(false)
    }
    connection.onClose = (error) => (error ? settle(() => reject(new Error(error))) : look(true))
    const payload = body === undefined ? null : new TextEncoder().encode(body)
    const lines = [
      `${method} ${target.pathname}${target.search} HTTP/1.1`,
      `Host: ${target.host}`,
      "Connection: close",
      ...Object.entries(headers).map(([k, v]) => `${safe(k)}: ${safe(v)}`),
      ...(payload ? [`Content-Length: ${payload.length}`] : []),
    ]
    connection.write(new TextEncoder().encode(`${lines.join("\r\n")}\r\n\r\n`))
    if (payload) connection.write(payload)
  })
}
