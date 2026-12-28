import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync } from "node:fs"
import net from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import tls from "node:tls"
import { X509Certificate } from "node:crypto"
import { afterEach, describe, expect, it } from "vitest"
import type { Stream } from "@/net/tcp"
import { authorityCertificate, pem } from "@/net/tls/certificate"
import { TlsStream } from "@/net/tls/session"

const closing: (() => void)[] = []
const utf8 = (s: string) => new TextEncoder().encode(s)
const text = (b: Uint8Array) => new TextDecoder().decode(b)

function wire(socket: net.Socket): Stream {
  const s: Stream = { onOpen() {}, onData() {}, onClose() {}, onSent() {}, patient: false, write: (d) => void socket.write(d), close: () => void socket.end() }
  socket.on("data", (d) => s.onData(new Uint8Array(d)))
  socket.on("close", () => s.onClose(null))
  socket.on("error", () => {})
  return s
}
const listen = (server: net.Server) =>
  new Promise<number>((resolve) => {
    closing.push(() => server.close())
    server.listen(0, "127.0.0.1", () => resolve((server.address() as net.AddressInfo).port))
  })

describe("TLS against Node's own", () => {
  afterEach(() => closing.splice(0).forEach((f) => f()))

  it.each([["the name", "computer-1.lan"], ["another name", "api.example.com"]])("the computer's server is trusted by its authority under %s", async (_, servername) => {
    const port = await listen(
      net.createServer((socket) => {
        const s = new TlsStream(wire(socket), { side: "server", names: (asked) => (asked ? [asked] : ["computer-1.lan"]) })
        s.onData = (d) => {
          s.write(joinedUpper(d))
          s.write(new Uint8Array(20000).fill(65))
          s.close()
        }
      }),
    )
    const client = tls.connect({ port, host: "127.0.0.1", servername, ca: pem(authorityCertificate()), minVersion: "TLSv1.2", maxVersion: "TLSv1.2" }, () => client.write("hello"))
    let got = ""
    client.on("data", (d) => (got += d))
    await new Promise<void>((resolve, reject) => client.on("end", resolve).on("error", reject))
    expect(client.authorized).toBe(true)
    expect(got).toBe(`HELLO${"A".repeat(20000)}`)
  })
  it.each([["RSA", ["rsa:2048"]], ["ECDSA", ["ec", "-pkeyopt", "ec_paramgen_curve:prime256v1"]]])("the browser reads a page from a device with an %s key", async (_, kind) => {
    const dir = mkdtempSync(path.join(tmpdir(), "tls-"))
    execFileSync("openssl", ["req", "-x509", "-newkey", ...kind, "-nodes", "-days", "9", "-subj", "/CN=lamp", "-keyout", `${dir}/key`, "-out", `${dir}/cert`], { stdio: "ignore" })
    const port = await listen(tls.createServer({ key: readFileSync(`${dir}/key`), cert: readFileSync(`${dir}/cert`), maxVersion: "TLSv1.2" }, (s) => s.on("data", (d) => s.end(`${d}!`.repeat(9000)))))
    const socket = net.connect(port, "127.0.0.1")
    const s = new TlsStream(wire(socket), { side: "client", host: "lamp.local" })
    s.write(utf8("page"))
    let got = ""
    const error = await new Promise((resolve) => {
      s.onData = (d) => (got += text(d))
      s.onClose = resolve
    })
    expect(error).toBeNull()
    expect(got).toBe("page!".repeat(9000))
  })
  it("says what is wrong when the port speaks no TLS", async () => {
    const port = await listen(net.createServer((s) => s.end("HTTP/1.1 400 Bad Request\r\n\r\n")))
    const s = new TlsStream(wire(net.connect(port, "127.0.0.1")), { side: "client", host: "x" })
    expect(await new Promise((resolve) => (s.onClose = resolve))).toContain("does not speak TLS")
  })
  it("the authority stays the same, so its text can live in a sketch", () => {
    const own = new X509Certificate(pem(authorityCertificate()))
    const sketch = readFileSync(path.resolve(import.meta.dirname, "../../firmware/esp8266/examples/Fetch/ca.h"), "utf8")
    expect(own.ca).toBe(true)
    expect(sketch).toContain(pem(authorityCertificate()))
  })
})
const joinedUpper = (d: Uint8Array) => utf8(text(d).toUpperCase())
