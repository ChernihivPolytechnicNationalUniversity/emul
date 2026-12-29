import { describe, expect, it } from "vitest"
import { knownResult } from "../../backend/worker/src/known-results"
import { percentOf } from "../../backend/worker/src/steps"
import { packResult, unpackResult } from "../../backend/worker/src/vm"

const DISK = 4096
const onDisk = (bytes: Buffer) => Buffer.concat([bytes, Buffer.alloc(DISK - bytes.length)])
const claiming = (header: object) => {
  const json = Buffer.from(JSON.stringify(header))
  const size = Buffer.alloc(4)
  size.writeUInt32LE(json.length)
  return onDisk(Buffer.concat([size, json]))
}

describe("what a build machine leaves on its result disk", () => {
  it("comes back as it was written, with the empty rest of the disk left out", () => {
    const out = { ok: true, log: "done — 1 Ω", elf: Buffer.from([1, 2, 3]), map: Buffer.from("map") }
    expect(unpackResult(onDisk(packResult(out)))).toEqual(out)
  })

  it("keeps a compile error and its log", () => {
    const out = { ok: false, log: "main.c:1:1: error: x", error: "gcc exited with 1" }
    expect(unpackResult(onDisk(packResult(out)))).toEqual(out)
  })

  it("is a failed build when the machine died before answering", () => {
    expect(unpackResult(Buffer.alloc(DISK))).toMatchObject({ ok: false, error: expect.stringContaining("memory or time") as string })
  })

  it.each([
    ["a header longer than the disk", onDisk(Buffer.from([0xff, 0xff, 0xff, 0x7f]))],
    ["an image longer than the disk", claiming({ ok: true, log: "", elf: DISK, map: null })],
    ["a negative length", claiming({ ok: true, log: "", elf: -1, map: null })],
    ["a log that is not text", claiming({ ok: true, log: 1, elf: null, map: null })],
  ])("is refused with %s", (_, disk) => {
    expect(() => unpackResult(disk)).toThrow("unreadable result")
  })
})

describe("a build made before", () => {
  const build = (input: object, ok: boolean, make: () => void) =>
    knownResult(input, packResult, unpackResult, () => {
      make()
      return Promise.resolve({ ok, log: "log", ...(ok && { elf: Buffer.from([7]) }) })
    })

  it("comes back without building when nothing changed, and is built when anything did", async () => {
    let builds = 0
    const input = { test: crypto.randomUUID() }
    const first = await build(input, true, () => builds++)
    expect(await build(input, true, () => builds++)).toEqual(first)
    expect(builds).toBe(1)
    await build({ ...input, opt: "-O0" }, true, () => builds++)
    expect(builds).toBe(2)
  })

  it("is tried again after it failed", async () => {
    let builds = 0
    const input = { test: crypto.randomUUID() }
    await build(input, false, () => builds++)
    await build(input, false, () => builds++)
    expect(builds).toBe(2)
  })
})

describe("how far a build is", () => {
  it("counts finished files, and never says 100 before the end", () => {
    expect([0, 1, 26, 51, 80].map((done) => percentOf(done, 50))).toEqual([null, 0, 50, 99, 99])
  })

  it("is not shown for a single file", () => {
    expect(percentOf(1, 1)).toBeNull()
  })
})
