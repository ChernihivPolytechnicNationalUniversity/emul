import { describe, expect, it } from "vitest"
import { DownloadMeter } from "@/project/download-meter"

const total = 3_000_000

describe("what a download says of itself", () => {
  it("gives the size, the speed and the time left", () => {
    const m = new DownloadMeter()
    for (let s = 0; s <= 10; s++) m.add({ received: s * 10_000, total }, s * 1000)
    expect(m.read(10_000)).toEqual({ percent: 3, detail: "100 KB of 3.0 MB · 10 KB/s · 4 min 50 s left" })
  })

  it("does not guess a speed from the first moment", () => {
    const m = new DownloadMeter()
    m.add({ received: 0, total }, 0)
    expect(m.read(200).detail).toBe("0 KB of 3.0 MB")
  })

  it("does not count what an earlier visit downloaded as speed", () => {
    const m = new DownloadMeter()
    m.add({ received: 2_000_000, total }, 0)
    m.add({ received: 2_100_000, total }, 2000)
    expect(m.read(2000).detail).toBe("2.1 MB of 3.0 MB · 50 KB/s · 18 s left")
  })

  it("says so when nothing comes, and goes on after", () => {
    const m = new DownloadMeter()
    m.add({ received: 0, total }, 0)
    m.add({ received: 500_000, total }, 1000)
    expect(m.read(9000).detail).toBe("500 KB of 3.0 MB · Waiting for the connection…")
    m.add({ received: 600_000, total }, 9500)
    expect(m.read(10_000).detail).toContain("/s")
  })
})
