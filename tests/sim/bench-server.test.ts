import { describe, expect, it } from "vitest"
import { checkedNetwork, changed, DEFAULT_NETWORK } from "@/net/doc"
import { ftpRows } from "@/net/ftp"
import { Network } from "@/net/network"
import { cleanName, Shelf } from "@/net/shelf"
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
  it("works with nothing set up, over HTTP, HTTPS and FTP", async () => {
    const network = open()
    for (const scheme of ["http", "https", "ftp"]) expect((await ask(network, `${scheme}://computer-1.lan/hello.txt`)).body).toBe("Hello from the bench!\n")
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
    for (const scheme of ["http", "https", "ftp"]) expect((await ask(network, `${scheme}://computer-1.lan/big.txt`)).body).toBe(text(data))
    network.apply(changed(two, "computer-1", { server: false }))
    await expect(ask(network, "http://computer-1.lan/")).rejects.toThrow("nothing listens")
  })
  it("does not run a page's name as HTML", async () => {
    const network = open(changed(two, "computer-1", { files: [{ name: "<img src=x>.txt", data: "" }] }))
    for (const scheme of ["http", "ftp"]) expect((await ask(network, `${scheme}://computer-1.lan/`)).body).not.toContain("<img")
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
})

it("reads listings of common FTP servers", () => {
  expect(ftpRows("-rw-rw-r--\t1\tesp\t20\tJan 01 00:00\thello.txt\r\ndrwxr-xr-x 1 a b 0 Jan 01 2024 my logs\r\ntype=file;size=5;modify=2024; x.csv\r\n")).toEqual([
    { name: "hello.txt", folder: false, size: 20 },
    { name: "my logs", folder: true, size: 0 },
    { name: "x.csv", folder: false, size: 5 },
  ])
})
