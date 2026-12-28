import { describe, expect, it } from "vitest"
import { relocated } from "@/components/network/page"
import { Computer, Lan } from "@/net/lan"
import { parseIp } from "@/net/packet"
import type { TcpConnection } from "@/net/tcp"
import { acceptOf, frameOf, openSocket } from "@/net/websocket"

class Server extends Computer {
  listen(port: number, take: (c: TcpConnection) => void) {
    this.listeners.set(port, take)
  }
}
const address = (ip: string) => ({ ip: parseIp(ip)!, mask: 0xffffff00, gateway: null, dns: null })
const latin = (b: Uint8Array) => new TextDecoder("latin1").decode(b)
const bytes = (t: string) => new TextEncoder().encode(t)

async function pair(answer: (key: string) => string, protocols: string[] = []) {
  const lan = new Lan()
  const pc = new Computer(lan, "02:00:00:00:00:01", address("10.0.0.1"))
  const server = new Server(lan, "02:00:00:00:00:02", address("10.0.0.2"))
  const events: unknown[] = []
  const received: Uint8Array[] = []
  let held: TcpConnection | null = null
  server.listen(81, (c) => {
    held = c
    c.onData = (d) => {
      const key = /Sec-WebSocket-Key: (\S+)/.exec(latin(d))?.[1]
      if (key) c.write(bytes(answer(key)))
      else received.push(d)
    }
  })
  const socket = await openSocket(pc, "ws://10.0.0.2:81/", protocols, { open: (p) => events.push(["open", p]), message: (m) => events.push(m), close: (code, reason, clean, problem) => events.push(["close", code, reason, clean, problem]) })
  await new Promise((r) => setTimeout(r))
  return { socket, events, received, wire: held! as TcpConnection, pc }
}
const good = (key: string) => `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptOf(key)}\r\n\r\n`

describe("WebSocket", () => {
  it.each(["", "Connection: keep-alive\r\n", "Connection: not-upgrade\r\n"])("rejects a 101 without the Upgrade connection token in %j", async (header) => {
    const { events } = await pair((key) => good(key).replace("Connection: Upgrade\r\n", header))
    expect(events).toEqual([["close", 1006, "", false, expect.any(String)]])
  })
  it.each(["keep-alive, uPgRaDe", "Upgrade\r\nConnection: keep-alive"])("recognizes the Upgrade token in %j", async (value) => {
    const { events } = await pair((key) => good(key).replace("Connection: Upgrade", "Connection: " + value))
    expect(events).toEqual([["open", ""]])
  })
  it("the handshake key matches RFC 6455", () => expect(acceptOf("dGhlIHNhbXBsZSBub25jZQ==")).toBe("s3pPLMBiTxaQ9kYGzzhZRbK+xOo="))
  it("a masked frame matches RFC 6455", () => expect([...frameOf(1, bytes("Hello"), Uint8Array.of(0x37, 0xfa, 0x21, 0x3d))]).toEqual([0x81, 0x85, 0x37, 0xfa, 0x21, 0x3d, 0x7f, 0x9f, 0x4d, 0x51, 0x58]))
  it("reads whole, split and long messages, answers a ping and closes cleanly", async () => {
    const { events, received, wire } = await pair(good)
    wire.write(Uint8Array.of(0x81, 5, ...bytes("Hello")))
    wire.write(Uint8Array.of(0x01, 3, ...bytes("Hel")))
    wire.write(Uint8Array.of(0x89, 1, 7))
    wire.write(Uint8Array.of(0x80, 2, ...bytes("lo")))
    for (const b of [0x82, 126, 0, 200, ...new Uint8Array(200)]) wire.write(Uint8Array.of(b))
    expect(events).toEqual([["open", ""], "Hello", "Hello", new Uint8Array(200)])
    expect([received[0][0], received[0][1], received[0][6] ^ received[0][2]]).toEqual([0x8a, 0x81, 7])
    wire.write(Uint8Array.of(0x88, 5, 0x03, 0xe9, ...bytes("bye")))
    expect(events.at(-1)).toEqual(["close", 1001, "bye", true, null])
  })
  it("says why a socket did not open", async () => {
    for (const [answer, why] of [
      [() => "HTTP/1.1 404 Not Found\r\n\r\n", "404"],
      [() => good("wrong"), "not answer as a WebSocket server"],
      [(k: string) => good(k).replace("\r\n\r\n", "\r\nSec-WebSocket-Protocol: chat\r\n\r\n"), "chat"],
    ] as const) {
      const { events } = await pair(answer)
      expect(events, `${answer.name} ${why}`).toHaveLength(1)
      expect((events[0] as unknown[])[4], `${answer.name} ${why}`).toContain(why)
    }
  })
  it("ends when the device leaves the network", async () => {
    const { events, pc } = await pair(good)
    pc.lost(parseIp("10.0.0.3")!)
    expect(events).toEqual([["open", ""]])
    pc.lost(parseIp("10.0.0.2")!)
    expect(events.at(-1)).toEqual(["close", 1006, "", false, "The device left the network."])
  })
})

describe("location on a page from a board", () => {
  it.each([
    ["new WebSocket('ws://' + location.hostname + ':81/')", "new WebSocket('ws://' + emulLocation.hostname + ':81/')"],
    ["`ws://${window.location.host}/ws`", "`ws://${emulLocation.host}/ws`"],
    ["location.href='/on'", "emulLocation.href='/on'"],
    ["window.location = '/off'", "emulLocation.href = '/off'"],
    ["location.reload()", "emulLocation.reload()"],
    ["if (location == x) y()", "if (location == x) y()"],
    ["sensor.location.href", "sensor.location.href"],
    ["let location = 'kitchen'; location = 'hall'", "let location = 'kitchen'; location = 'hall'"],
    ["function put(location) { location = 1 }", "function put(location) { location = 1 }"],
    ["location.hash", "location.hash"],
  ])("%s", (from, to) => expect(relocated(from)).toBe(to))
})
