import { describe, expect, it } from "vitest"
import { FEATURES, type Feature } from "@/components/whats-new/features"
import { FRESH_DAYS, MAX_SHOWN, newest, unseen } from "@/components/whats-new/unseen"

const f = (id: string, date: string): Feature => ({ id, date, title: id, text: id })
const today = new Date("2026-12-20T12:00:00Z")

describe("features not seen yet", () => {
  it("shows nothing on a first visit", () => {
    expect(unseen([f("a", "2026-12-19")], null, today)).toEqual([])
    expect(unseen([f("a", "2026-12-19")], null, today, true).map((x) => x.id)).toEqual(["a"])
    expect(unseen([f("old", "2026-06-01")], null, today, true)).toEqual([])
  })

  it("shows features released since the last visit, newest first", () => {
    const list = [f("a", "2026-12-01"), f("b", "2026-12-10"), f("c", "2026-12-18")]
    expect(unseen(list, "2026-12-01", today).map((x) => x.id)).toEqual(["c", "b"])
  })

  it("drops features older than the fresh window after a long absence", () => {
    const list = [f("old", "2026-06-01"), f("new", "2026-12-15")]
    expect(unseen(list, "2026-01-01", today).map((x) => x.id)).toEqual(["new"])
    expect(unseen([f("old", "2026-06-01")], "2026-01-01", today)).toEqual([])
  })

  it("caps how many it shows", () => {
    const list = Array.from({ length: 10 }, (_, i) => f(`x${i}`, `2026-12-${String(i + 1).padStart(2, "0")}`))
    expect(unseen(list, "2026-11-30", today)).toHaveLength(MAX_SHOWN)
  })

  it("treats today's local date as released", () => {
    expect(unseen([f("today", "2026-12-21")], "2026-12-20", new Date(2026, 11, 21, 0, 30))).toHaveLength(1)
  })

  it("hides features dated in the future", () => {
    expect(unseen([f("soon", "2026-12-25")], "2026-12-01", today)).toEqual([])
  })

  it("has unique ids and ISO dates", () => {
    expect(new Set(FEATURES.map((x) => x.id)).size).toBe(FEATURES.length)
    for (const x of FEATURES) expect(x.date, `${x.id}`).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(newest(FEATURES)).not.toBeNull()
    expect(FRESH_DAYS).toBeGreaterThan(0)
  })
})
