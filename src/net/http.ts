import { browseFtp } from "./ftp"
import type { Computer } from "./lan"
import type { Stream } from "./tcp"

const TIMEOUT_MS = 10000
const MAX_BODY = 8 * 1024 * 1024
const TLS_TIMEOUT_MS = 30000
const HTTP_PORT = 80
const HTTPS_PORT = 443

export type HttpRequest = { method: string; url: string; headers?: Record<string, string>; body?: string | Uint8Array }
export type HttpAsked = { method: string; path: string; headers: Record<string, string>; body: Uint8Array; old: boolean }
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
    const headers = headersOf(lines)
    const code = Number(status[1])
    const rest = this.bytes.subarray(end + 4)
    const done = (body: Uint8Array): HttpResponse => ({ status: code, reason: status[2], headers, body: body.slice() })
    if (headOnly || code === 204 || code === 304) return done(new Uint8Array(0))
    if (headers["transfer-encoding"]?.toLowerCase().includes("chunked")) {
      const whole = dechunk(rest)
      return whole && done(whole.body)
    }
    const length = /^\d+$/.test(headers["content-length"] ?? "") ? Number(headers["content-length"]) : null
    if (length === null) return ended ? done(rest) : null
    return rest.length >= length ? done(rest.subarray(0, length)) : null
  }
  readRequest(limit: number): HttpAsked | null {
    const end = indexOf(this.bytes, "\r\n\r\n")
    if (this.bytes.length > limit) throw new Error("The request is too large.")
    if (end < 0) return null
    const [first, ...lines] = new TextDecoder("latin1").decode(this.bytes.subarray(0, end)).split("\r\n")
    const asked = /^([A-Z]+) (\S+) HTTP\/1\.(\d)$/.exec(first)
    if (!asked) throw new Error("This is not an HTTP request.")
    const headers = headersOf(lines)
    const rest = this.bytes.subarray(end + 4)
    let body: Uint8Array
    let used: number
    if (headers["transfer-encoding"]?.toLowerCase().includes("chunked")) {
      const whole = dechunk(rest)
      if (!whole) return null
      body = whole.body
      used = whole.used
    } else {
      used = Number(headers["content-length"] ?? 0)
      if (!Number.isInteger(used) || used < 0) throw new Error("Bad length.")
      if (rest.length < used) return null
      body = rest.slice(0, used)
    }
    this.bytes = rest.slice(used)
    return { method: asked[1], path: asked[2], headers, body, old: asked[3] === "0" }
  }
}
function headersOf(lines: string[]) {
  const headers: Record<string, string> = {}
  for (const line of lines) {
    const colon = line.indexOf(":")
    if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim()
  }
  return headers
}
export function uploadIn({ headers = {}, body }: HttpRequest): { name: string; data: Uint8Array } | null {
  const type = Object.entries(headers).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? ""
  const boundary = /boundary="?([^";]+)"?/i.exec(type)?.[1]
  if (!boundary || !(body instanceof Uint8Array)) return null
  const head = indexOf(body, "\r\n\r\n")
  const end = indexOf(body, `\r\n--${boundary}`, head)
  const name = /filename="([^"]*)"/i.exec(new TextDecoder().decode(body.subarray(0, Math.max(0, head))))?.[1]
  return head < 0 || end < 0 || !name ? null : { name, data: body.slice(head + 4, end) }
}

function indexOf(bytes: Uint8Array, text: string, from = 0) {
  outer: for (let i = from; i + text.length <= bytes.length; i++) {
    for (let k = 0; k < text.length; k++) if (bytes[i + k] !== text.charCodeAt(k)) continue outer
    return i
  }
  return -1
}
function dechunk(bytes: Uint8Array): { body: Uint8Array; used: number } | null {
  const parts: Uint8Array[] = []
  let used: number
  for (let at = 0; ; ) {
    const line = indexOf(bytes, "\r\n", at)
    if (line < 0) return null
    const size = parseInt(new TextDecoder("latin1").decode(bytes.subarray(at, line)), 16)
    if (Number.isNaN(size)) throw new Error("The device sent a broken chunked answer.")
    if (size === 0) {
      const end = indexOf(bytes, "\r\n\r\n", line)
      if (end < 0) return null
      used = end + 4
      break
    }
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
  return { body: out, used }
}

const safe = (text: string) => text.replace(/[\r\n]/g, "")

export async function fetchHttp(computer: Computer, request: HttpRequest): Promise<HttpResponse> {
  const target = new URL(request.url)
  if (!["http:", "https:", "ftp:"].includes(target.protocol)) throw new Error("Only http://, https:// and ftp:// addresses open here.")
  if (!computer.address) throw new Error("This computer has no address. Connect it to a router.")
  const ip = await computer.resolve(target.hostname)
  if (ip === null) throw new Error(`Nobody in this network is called “${target.hostname}”, and there is no internet here.`)
  if (target.protocol === "ftp:") return browseFtp(computer, ip, target, request, uploadIn(request))
  return talk(computer, ip, target, request)
}

function talk(computer: Computer, ip: number, target: URL, { method, headers = {}, body }: HttpRequest): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const reader = new HttpReader()
    const secure = target.protocol === "https:"
    const port = target.port ? Number(target.port) : secure ? HTTPS_PORT : HTTP_PORT
    const connection: Stream = secure ? computer.connectSecurely(ip, port, target.hostname) : computer.connect(ip, port)
    const patience = secure ? TLS_TIMEOUT_MS : TIMEOUT_MS
    const settle = (act: () => void) => {
      clearTimeout(timer)
      connection.onClose = () => {}
      connection.onData = () => {}
      connection.onSent = () => {}
      connection.close()
      act()
    }
    let timer: ReturnType<typeof setTimeout>
    const wait = () => {
      clearTimeout(timer)
      timer = setTimeout(() => settle(() => reject(new Error(`${target.hostname} did not answer in ${patience / 1000} s.`))), patience)
    }
    wait()
    connection.onSent = wait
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
      wait()
      reader.add(data)
      look(false)
    }
    connection.onClose = (error) => (error ? settle(() => reject(new Error(error))) : look(true))
    const payload = body === undefined ? null : typeof body === "string" ? new TextEncoder().encode(body) : body
    const lines = [
      `${method} ${target.pathname}${target.search} HTTP/1.1`,
      `Host: ${target.host}`,
      "Connection: close",
      ...(target.username ? [`Authorization: Basic ${btoa(`${decodeURIComponent(target.username)}:${decodeURIComponent(target.password)}`)}`] : []),
      ...Object.entries(headers).map(([k, v]) => `${safe(k)}: ${safe(v)}`),
      ...(payload ? [`Content-Length: ${payload.length}`] : []),
    ]
    connection.write(new TextEncoder().encode(`${lines.join("\r\n")}\r\n\r\n`))
    if (payload) connection.write(payload)
  })
}
