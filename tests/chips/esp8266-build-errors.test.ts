import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it, vi } from "vitest"

const compiler = vi.hoisted(() => vi.fn<(file: string, args: string[]) => Promise<{ stderr: string; stdout: string }>>())
vi.mock("node:child_process", async (original) => {
  const { promisify } = await import("node:util")
  return { ...await original<typeof import("node:child_process")>(), execFile: Object.assign(vi.fn(), { [promisify.custom]: compiler }) }
})

const root = await mkdtemp(path.join(tmpdir(), "esp-build-test-"))
await mkdir(path.join(root, "built"))
await writeFile(path.join(root, "built/libraries.json"), JSON.stringify([{ name: "Clock", headers: ["Clock.h"], includes: ["clock"], uses: [], objects: [] }]))
vi.stubEnv("ESP8266_ROOT", root)
const { buildEsp8266 } = await import("../../backend/worker/src/esp8266")
const files = [{ path: "Sketch.ino", content: "void setup() {}\nvoid loop() {}\n" }, ...Array.from({ length: 10 }, (_, i) => ({ path: `${i}.cpp`, content: "" }))]

describe("ESP8266 build errors", () => {
  afterAll(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })

  it("retries a resolvable include and stops on the first unrecoverable preprocessing error", async () => {
    compiler.mockReset()
      .mockRejectedValueOnce({ code: 1, stderr: "fatal error: Clock.h: No such file or directory" })
      .mockRejectedValue({ code: 1, stderr: "Sketch.ino:2: error: #error failed" })
    const result = await buildEsp8266(files)
    expect.soft(result.ok).toBe(false)
    expect.soft(result.log).toContain("Sketch.ino:2: error: #error failed")
    expect.soft(compiler.mock.calls.length).toBe(2)
    expect.soft(compiler.mock.calls[1][1]).toContain("-Iclock")
  })

  it("drains only the compiles in flight on failure and bounds the combined diagnostics", async () => {
    compiler.mockReset().mockImplementation(async (_, args) => {
      if (args.includes("-E")) return { stdout: "", stderr: "" }
      throw Object.assign(new Error(), { code: 1, stderr: "compile error\n" + "x".repeat(1_100_000) })
    })
    const result = await buildEsp8266(files)
    expect.soft(result.ok).toBe(false)
    expect.soft(result.log.startsWith("# ESP8266EX")).toBe(true)
    expect.soft(result.log.includes("compile error")).toBe(true)
    expect.soft(Buffer.byteLength(result.log)).toBeLessThanOrEqual(4 * 1024 * 1024)
    expect.soft(compiler.mock.calls.filter(([, args]) => args.includes("-c")).length).toBeLessThanOrEqual(4)
  })
})
