import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { randomBytes } from "node:crypto"
import { gzipSync } from "node:zlib"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { download, downloadResuming, gunzip, type PartStore, type Progress } from "@/project/download"
import { waitForJob } from "@/project/api"
import { split } from "@/collab/elements"
import { clientIp } from "../../backend/api/src/client-ip"

const image = randomBytes(3 * 1024 * 1024)
const packed = gzipSync(image)
const pauses = [5, 5, 5]

function memory(): PartStore & { parts: Map<string, Uint8Array> } {
  const parts = new Map<string, Uint8Array>()
  return { parts, get: async (k) => parts.get(k), put: async (k, b) => void parts.set(k, b), drop: async (k) => void parts.delete(k) }
}

let server: Server
let url: string
let asked: number[] = []
let sent = 0
let behave: { cutAfter?: number; ranges?: boolean; status?: number; hang?: boolean } = {}

beforeAll(async () => {
  server = createServer((req, res) => {
    const from = behave.ranges === false ? 0 : Number(/bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1] ?? 0)
    asked.push(from)
    if (behave.status) return void res.writeHead(behave.status).end()
    const body = packed.subarray(from, behave.cutAfter ? from + behave.cutAfter : undefined)
    res.writeHead(from ? 206 : 200, { "content-length": packed.length - from })
    sent += body.length
    if (behave.cutAfter && from + body.length < packed.length) res.write(body, () => !behave.hang && setTimeout(() => res.destroy(), 5))
    else res.end(body)
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
})
afterAll(() => {
  server.closeAllConnections()
  server.close()
})
beforeEach(() => {
  asked = []
  sent = 0
  behave = {}
})

const get = (store: PartStore, more: { signal?: AbortSignal; onProgress?: (p: Progress) => void; stallMs?: number } = {}) => downloadResuming(async () => url, { key: "job/firmware", total: packed.length, store, pauses, ...more })

describe("a 3 MB image over a connection that keeps dropping", () => {
  it("arrives whole, each attempt going on where the last one stopped", async () => {
    behave = { cutAfter: 200_000 }
    const seen: number[] = []
    const got = await get(memory(), { onProgress: (p) => seen.push(p.received) })
    expect(Buffer.from(await gunzip(got)).equals(image)).toBe(true)
    expect(asked.length).toBeGreaterThan(pauses.length + 5)
    expect(asked).toEqual([...asked].sort((a, b) => a - b))
    expect(seen).toEqual([...seen].sort((a, b) => a - b))
  })

  it("goes on after the page was reloaded", async () => {
    const store = memory()
    behave = { cutAfter: 1_000_000 }
    const leaving = new AbortController()
    await expect(get(store, { signal: leaving.signal, onProgress: (p) => p.received >= 900_000 && leaving.abort() })).rejects.toThrow()
    await new Promise((r) => setTimeout(r, 20))
    const kept = store.parts.get("job/firmware")!.length
    expect(kept).toBeGreaterThan(500_000)
    asked = []
    behave = {}
    expect(Buffer.from(await get(store)).equals(packed)).toBe(true)
    expect(asked).toEqual([kept])
    expect(store.parts.size).toBe(0)
  })

  it("starts over when the server ignores the range", async () => {
    const store = memory()
    store.parts.set("job/firmware", new Uint8Array(1000))
    behave = { ranges: false }
    expect(Buffer.from(await get(store)).equals(packed)).toBe(true)
  })

  it("notices a connection that went silent", async () => {
    behave = { cutAfter: 1_000_000, hang: true }
    expect(Buffer.from(await get(memory(), { stallMs: 150 })).equals(packed)).toBe(true)
    expect(asked.length).toBeGreaterThan(2)
  })

  it("gives up on a file that is gone, at once", async () => {
    behave = { status: 404 }
    await expect(get(memory())).rejects.toMatchObject({ status: 404 })
    expect(asked.length).toBe(1)
  })

  it("gives up after a while of nothing, keeping what came", async () => {
    const store = memory()
    store.parts.set("job/firmware", new Uint8Array(packed.subarray(0, 5000)))
    behave = { status: 503 }
    await expect(get(store)).rejects.toMatchObject({ status: 503 })
    expect(asked.length).toBe(pauses.length + 1)
    expect(store.parts.get("job/firmware")!.length).toBe(5000)
  })

  it("reports a plain download as it goes", async () => {
    let last: Progress | null = null
    expect((await download(url, { total: packed.length, onProgress: (p) => (last = p) })).length).toBe(packed.length)
    expect(last).toEqual({ received: packed.length, total: packed.length })
  })
})

describe("the visitor's address behind Cloudflare", () => {
  it("is Cloudflare's word only when Cloudflare is the one asking", () => {
    expect(clientIp({ "x-real-ip": "162.158.1.1", "cf-connecting-ip": "203.0.113.7" }, "10.0.0.1")).toBe("203.0.113.7")
    expect(clientIp({ "x-real-ip": "2606:4700::1", "cf-connecting-ip": "203.0.113.7" }, "10.0.0.1")).toBe("203.0.113.7")
    expect(clientIp({ "x-real-ip": "198.51.100.9", "cf-connecting-ip": "203.0.113.7" }, "10.0.0.1")).toBe("198.51.100.9")
    expect(clientIp({}, "10.0.0.1")).toBe("10.0.0.1")
  })
})

describe("waiting for a build", () => {
  it("stops the moment it is cancelled", async () => {
    const real = globalThis.fetch
    let polls = 0
    globalThis.fetch = (async () => {
      polls++
      return Response.json({ id: "J", state: "active", result: null, artifacts: [], error: null })
    }) as typeof fetch
    try {
      const stop = new AbortController()
      const waiting = waitForJob("J", stop.signal, 10)
      setTimeout(() => stop.abort(new DOMException("Cancelled", "AbortError")), 55)
      await expect(waiting).rejects.toMatchObject({ name: "AbortError" })
      const then = polls
      await new Promise((r) => setTimeout(r, 60))
      expect(polls).toBe(then)
    } finally {
      globalThis.fetch = real
    }
  })
})

describe("a live room with a tab from before this version", () => {
  it("keeps the new prop where the old version writes it, so the two do not rewrite each other", () => {
    const parts = split({ objects: [{ id: "b", def: "nucleo-f429zi", x: 0, y: 0, props: { ref: "U1", firmware: "f.elf", firmwareData: "AA==", firmwareBuild: "", firmwareDebug: "job:J" } }], wires: [], parts: {} })
    expect(JSON.parse(parts.get("o:b")!).props).toEqual({ ref: "U1", firmwareDebug: "job:J" })
    expect(Object.keys(JSON.parse(parts.get("f:b")!))).toEqual(["firmware", "firmwareData", "firmwareBuild"])
  })
})
