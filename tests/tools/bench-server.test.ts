import { describe, expect, it } from "vitest"
import { checkedNetwork, changed, DEFAULT_NETWORK } from "@/net/doc"
import { ftpRows, serveFtp } from "@/net/ftp"
import { HttpReader } from "@/net/http"
import { Computer, Lan } from "@/net/lan"
import { Network } from "@/net/network"
import { cleanName, Shelf } from "@/net/shelf"
import { TcpConnection } from "@/net/tcp"
import { bytesToBase64 } from "@/lib/bytes"

const utf8 = (s: string) => new TextEncoder().encode(s)
const text = (b: Uint8Array) => new TextDecoder().decode(b)
const two = {
  devices: [...DEFAULT_NETWORK.devices, { id: "computer-2", kind: "computer" as const, name: "Computer 2", x: 400, y: 144 }],
  cables: [...DEFAULT_NETWORK.cables, { id: "cable-2", a: "router", aPort: 2, b: "computer-2", bPort: 1 }],
}
const open = (doc = two) => {
  const network = new Network()
  network.apply(doc)
  return network
}
const ask = async (network: Network, url: string, more = {}) => {
  const r = await network.browse("computer-2", { method: "GET", url, ...more })
  return { status: r.status, body: text(r.body), headers: r.headers }
}

describe("the server on a computer", () => {
  it.each(["STOR", "APPE"])("rejects an interrupted %s and preserves the previous file", async (verb) => {
    const shelf = new Shelf()
    shelf.share([{ name: "sample.bin", data: Uint8Array.of(9) }])
    const server = new Computer(new Lan(), "02:00:00:00:00:01")
    const control = new TcpConnection(21, 50001, () => true)
    const replies: number[] = []
    control.write = (data) => void replies.push(Number(text(data).slice(0, 3)))
    serveFtp(server, control, 1, shelf)
    control.onData(utf8("EPSV\r\n"))
    const [port, accept] = [...server.listeners][0]
    const data = new TcpConnection(port, 50002, () => true)
    accept(data, 1, "02:00:00:00:00:02")
    control.onData(utf8(verb + " sample.bin\r\n"))
    await Promise.resolve()
    data.onData(Uint8Array.of(1))
    data.abort("The device dropped the connection.")
    await Promise.resolve()
    control.onData(utf8("NOOP\r\n"))
    expect.soft(replies).toEqual([229, 150, 426, 200])
    expect.soft(shelf.find("sample.bin")?.data).toEqual(Uint8Array.of(9))
    expect.soft(shelf.received).toHaveLength(0)
  })
  it("works with nothing set up, over HTTP, HTTPS and FTP", async () => {
    const network = open()
    for (const scheme of ["http", "https", "ftp"]) expect((await ask(network, `${scheme}://computer-1.lan/hello.txt`)).body, scheme).toBe("Hello from the bench!\n")
    expect((await ask(network, "http://computer-1.lan/")).body).toContain("hello.txt")
    expect((await ask(network, "http://computer-1.lan/none")).status).toBe(404)
  })
  it("gives the files of the project, takes new ones and keeps what was posted", async () => {
    const network = open(changed(two, "computer-1", { files: [{ name: "data/a b.json", data: bytesToBase64(utf8("{}")) }] }))
    expect(await ask(network, "http://computer-1.lan/data/a%20b.json")).toMatchObject({ status: 200, body: "{}", headers: { "content-type": "application/json" } })
    expect((await ask(network, "ftp://computer-1.lan/")).body).toContain("data/")
    expect((await ask(network, "ftp://computer-1.lan/data/")).body).toContain("a b.json")
    expect((await ask(network, "http://computer-1.lan/log.txt", { method: "PUT", body: "one" })).status).toBe(201)
    expect((await ask(network, "http://computer-1.lan/log.txt")).body).toBe("one")
    await ask(network, "http://computer-1.lan/api?x=1", { method: "POST", body: "t=1" })
    expect(network.shelfOf("computer-1")!.received.map((r) => [r.what, r.text])).toEqual([["log.txt", "one"], ["POST /api?x=1", "t=1"]])
  })
  it("sends a large file whole and can be turned off", async () => {
    const data = new Uint8Array(300_000).map((_, i) => 32 + (i % 90))
    const network = open(changed(two, "computer-1", { files: [{ name: "big.txt", data: bytesToBase64(data) }] }))
    for (const scheme of ["http", "https", "ftp"]) expect((await ask(network, `${scheme}://computer-1.lan/big.txt`)).body, scheme).toBe(text(data))
    network.apply(changed(two, "computer-1", { server: false }))
    await expect(ask(network, "http://computer-1.lan/")).rejects.toThrow("nothing listens")
  })
  it("does not run a page's name as HTML", async () => {
    const network = open(changed(two, "computer-1", { files: [{ name: "<img src=x>.txt", data: "" }] }))
    for (const scheme of ["http", "ftp"]) expect((await ask(network, `${scheme}://computer-1.lan/`)).body, scheme).not.toContain("<img")
  })
})

describe("chunked HTTP bodies", () => {
  it.each(["", "X-Test: complete\r\n"])("waits for the final empty line after %j", (trailer) => {
    const reader = new HttpReader()
    reader.add(utf8("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n1\r\na\r\n0\r\n"))
    expect.soft(reader.read(false, false)).toBeNull()
    reader.add(utf8(trailer + "\r"))
    expect.soft(reader.read(true, false)).toBeNull()
    reader.add(utf8("\n"))
    expect.soft(reader.read(false, false)).toMatchObject({ status: 200, body: utf8("a") })
  })
  it("keeps the next request after the trailer section", () => {
    const reader = new HttpReader()
    reader.add(utf8("POST /a HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n0\r\nX-Test: complete\r\n"))
    expect.soft(reader.readRequest(1024)).toBeNull()
    reader.add(utf8("\r\nGET /b HTTP/1.1\r\n\r\n"))
    expect.soft(reader.readRequest(1024)?.path).toBe("/a")
    expect.soft(reader.readRequest(1024)?.path).toBe("/b")
  })
})

describe("files of the project", () => {
  it("broken ones are dropped when a project opens", () => {
    const files = [{ name: "ok.txt", data: "QQ==" }, { name: "ok.txt", data: "QQ==" }, { name: "bad", data: "***" }, { name: "/../", data: "" }, { name: 1 }, null]
    const doc = checkedNetwork({ ...two, devices: two.devices.map((d) => (d.id === "computer-1" ? { ...d, files, server: false } : d)) })!
    expect(doc.devices.find((d) => d.id === "computer-1")).toMatchObject({ files: [{ name: "ok.txt", data: "QQ==" }], server: false })
    expect(doc.devices.find((d) => d.id === "computer-2")).not.toHaveProperty("files")
  })
  it("names never leave the shelf", () => {
    expect(cleanName("/a/../../b//c.txt")).toBe("b/c.txt")
    expect(cleanName("a\nb")).toBeNull()
    expect(new Shelf().put("HTTP", "x", new Uint8Array(17 * 1024 * 1024))).toBe(false)
  })
  it("listings of common FTP servers are read", () => {
    expect(ftpRows("-rw-rw-r--\t1\tesp\t20\tJan 01 00:00\thello.txt\r\ndrwxr-xr-x 1 a b 0 Jan 01 2024 my logs\r\ntype=file;size=5;modify=2024; x.csv\r\n")).toEqual([
      { name: "hello.txt", folder: false, size: 20 },
      { name: "my logs", folder: true, size: 0 },
      { name: "x.csv", folder: false, size: 5 },
    ])
  })
})
