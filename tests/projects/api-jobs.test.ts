import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { waitForJob } from "@/project/api"

describe("waiting for a build", () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("asks again until it is cancelled, and never after", async () => {
    const ask = vi.fn(async () => Response.json({ id: "J", state: "active", result: null, artifacts: [], error: null }))
    vi.stubGlobal("fetch", ask)
    const stop = new AbortController()
    const ended = waitForJob("J", stop.signal, 10).then(() => "done", (error: Error) => error.name)
    await vi.advanceTimersByTimeAsync(55)
    expect(ask).toHaveBeenCalledTimes(6)
    stop.abort(new DOMException("Cancelled", "AbortError"))
    expect(await ended).toBe("AbortError")
    await vi.advanceTimersByTimeAsync(60)
    expect(ask).toHaveBeenCalledTimes(6)
  })
})
