import { ByteQueue } from "./bytes"
import { joined, sha1 } from "./crypto"
import type { Computer } from "./lan"
import type { Stream } from "./tcp"

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
const OP = { MORE: 0, TEXT: 1, BINARY: 2, CLOSE: 8, PING: 9, PONG: 10 } as const
const CODE = { NORMAL: 1000, PROTOCOL: 1002, NONE: 1005, LOST: 1006, TEXT: 1007, LARGE: 1009 } as const
const HANDSHAKE_MS = 10000
const SECURE_HANDSHAKE_MS = 30000
const CLOSING_MS = 3000
const MAX_MESSAGE = 8 * 1024 * 1024
const MAX_HEAD = 16 * 1024

export type SocketEvents = { open(protocol: string): void; message(data: string | Uint8Array): void; close(code: number, reason: string, clean: boolean, problem: string | null): void }
export type Socket = { send(data: string | Uint8Array): void; close(code?: number, reason?: string): void }

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
export const acceptOf = (key: string) => base64(sha1(new TextEncoder().encode(key + GUID)))

export function frameOf(op: number, data: Uint8Array, mask: Uint8Array): Uint8Array {
  const n = data.length
  const size = n < 126 ? [n] : n < 65536 ? [126, n >> 8, n & 255] : [127, 0, 0, 0, 0, n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]
  size[0] |= 128
  return joined([128 | op, ...size], mask, data.map((b, i) => b ^ mask[i & 3]))
}

export async function openSocket(computer: Computer, address: string, protocols: string[], on: SocketEvents): Promise<Socket> {
  const target = new URL(address)
  const secure = target.protocol === "wss:"
  if (!secure && target.protocol !== "ws:") throw new Error("Only ws:// and wss:// sockets open here.")
  if (!computer.address) throw new Error("This computer has no address. Connect it to a router.")
  const ip = await computer.resolve(target.hostname)
  if (ip === null) throw new Error(`Nobody in this network is called “${target.hostname}”.`)
  return new WebSocketClient(secure ? computer.connectSecurely(ip, Number(target.port || 443), target.hostname) : computer.connect(ip, Number(target.port || 80)), target, protocols, on)
}

class WebSocketClient implements Socket {
  private readonly connection: Stream
  private readonly on: SocketEvents
  private readonly protocols: string[]
  private readonly queue = new ByteQueue()
  private readonly key = base64(crypto.getRandomValues(new Uint8Array(16)))
  private state: "opening" | "open" | "closing" | "closed" = "opening"
  private kind = 0
  private parts: Uint8Array[] = []
  private size = 0
  private timer: ReturnType<typeof setTimeout>

  constructor(connection: Stream, target: URL, protocols: string[], on: SocketEvents) {
    this.connection = connection
    this.on = on
    this.protocols = protocols
    this.timer = setTimeout(() => this.end(CODE.LOST, "", false, "The device did not answer the WebSocket request."), target.protocol === "wss:" ? SECURE_HANDSHAKE_MS : HANDSHAKE_MS)
    connection.onClose = (error) => this.end(CODE.LOST, "", false, error ?? "The device closed the connection.")
    connection.onData = (data) => {
      this.queue.add(data)
      this.look()
    }
    const lines = [
      `GET ${target.pathname}${target.search} HTTP/1.1`,
      `Host: ${target.host}`,
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Key: ${this.key}`,
      "Sec-WebSocket-Version: 13",
      `Origin: ${target.protocol === "wss:" ? "https" : "http"}://${target.hostname}`,
      ...(protocols.length ? [`Sec-WebSocket-Protocol: ${protocols.join(", ")}`] : []),
    ]
    connection.write(new TextEncoder().encode(`${lines.join("\r\n")}\r\n\r\n`))
  }
  send(data: string | Uint8Array) {
    if (this.state !== "open") return
    this.frame(typeof data === "string" ? OP.TEXT : OP.BINARY, typeof data === "string" ? new TextEncoder().encode(data) : data)
  }
  close(code?: number, reason = "") {
    if (this.state === "opening") return this.end(CODE.LOST, "", false, null)
    if (this.state !== "open") return
    this.state = "closing"
    this.frame(OP.CLOSE, code === undefined ? new Uint8Array(0) : joined([code >> 8, code & 255], new TextEncoder().encode(reason)))
    this.timer = setTimeout(() => this.end(CODE.LOST, "", false, null), CLOSING_MS)
  }
  private frame(op: number, data: Uint8Array) {
    this.connection.write(frameOf(op, data, crypto.getRandomValues(new Uint8Array(4))))
  }
  private end(code: number, reason: string, clean: boolean, problem: string | null) {
    if (this.state === "closed") return
    this.state = "closed"
    clearTimeout(this.timer)
    this.connection.onData = () => {}
    this.connection.onClose = () => {}
    this.connection.patient = false
    this.connection.close()
    this.on.close(code, reason, clean, problem)
  }
  private fail(code: number, problem: string) {
    if (this.state === "open") this.frame(OP.CLOSE, Uint8Array.of(code >> 8, code & 255))
    this.end(CODE.LOST, "", false, problem)
  }
  private look() {
    if (this.state === "opening" && !this.greeted()) return
    while (this.state === "open" || this.state === "closing") {
      const b = this.queue.view
      if (b.length < 2) return
      const [first, second] = b
      const short = second & 127
      const start = short === 126 ? 4 : short === 127 ? 10 : 2
      if (first & 0x70 || second & 128) return this.fail(CODE.PROTOCOL, "The device sent a broken WebSocket frame.")
      if (b.length < start) return
      const view = new DataView(b.buffer, b.byteOffset)
      const length = short === 126 ? view.getUint16(2) : short === 127 ? view.getUint32(2) * 2 ** 32 + view.getUint32(6) : short
      if (this.size + length > MAX_MESSAGE) return this.fail(CODE.LARGE, "The WebSocket message is too large.")
      if (b.length < start + length) return
      this.take(first & 15, (first & 128) !== 0, this.queue.take(start + length).slice(start))
    }
  }
  private greeted(): boolean {
    const bytes = this.queue.view
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, MAX_HEAD))
    const end = head.indexOf("\r\n\r\n")
    if (end < 0) {
      if (bytes.length >= MAX_HEAD) this.end(CODE.LOST, "", false, "The device did not answer as a WebSocket server.")
      return false
    }
    this.queue.take(end + 4)
    const [status, ...lines] = head.slice(0, end).split("\r\n")
    const fields = lines.map((l) => [l.slice(0, l.indexOf(":")).trim().toLowerCase(), l.slice(l.indexOf(":") + 1).trim()] as const)
    const headers = new Map(fields)
    const upgrade = fields.some(([name, value]) => name === "connection" && value.split(",").some((t) => t.trim().toLowerCase() === "upgrade"))
    const protocol = headers.get("sec-websocket-protocol") ?? ""
    const problem = !/^HTTP\/1\.1 101\b/.test(status)
      ? `The device refused the WebSocket: ${status}`
      : !upgrade || headers.get("upgrade")?.toLowerCase() !== "websocket" || headers.get("sec-websocket-accept") !== acceptOf(this.key)
        ? "The device did not answer as a WebSocket server."
        : protocol && !this.protocols.includes(protocol)
          ? `The device chose the protocol “${protocol}”, which the page did not offer.`
          : null
    if (problem) {
      this.end(CODE.LOST, "", false, problem)
      return false
    }
    clearTimeout(this.timer)
    this.state = "open"
    this.connection.patient = true
    this.on.open(protocol)
    return true
  }
  private take(op: number, last: boolean, data: Uint8Array) {
    if (op >= OP.CLOSE && (!last || data.length > 125)) return this.fail(CODE.PROTOCOL, "The device sent a broken WebSocket frame.")
    if (op === OP.PING) return this.state === "open" ? this.frame(OP.PONG, data) : undefined
    if (op === OP.PONG) return
    if (op === OP.CLOSE) {
      if (this.state === "open") this.frame(OP.CLOSE, data.subarray(0, 2))
      const code = data.length >= 2 ? (data[0] << 8) | data[1] : CODE.NONE
      return this.end(code, new TextDecoder().decode(data.subarray(2)), true, null)
    }
    if (op > OP.BINARY || (op === OP.MORE) !== this.kind > 0) return this.fail(CODE.PROTOCOL, "The device sent a broken WebSocket frame.")
    if (op !== OP.MORE) this.kind = op
    this.parts.push(data)
    this.size += data.length
    if (!last) return
    const whole = joined(...this.parts)
    const kind = this.kind
    this.kind = this.size = 0
    this.parts = []
    if (kind === OP.BINARY) return this.on.message(whole)
    let text: string
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(whole)
    } catch {
      return this.fail(CODE.TEXT, "The device sent text that is not UTF-8.")
    }
    this.on.message(text)
  }
}
