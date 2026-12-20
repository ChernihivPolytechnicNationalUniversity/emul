import { describe, expect, it } from "vitest"
import type { EventData } from "@/lib/analytics"
import { createSearchLog, LEFT_WITHIN_MS, MAX_QUERY, SEARCH_EVENT, type SearchSnapshot } from "@/components/palette/search-session"

const found = (n: number, corrected = false): SearchSnapshot => ({ rows: Array(n).fill(0), similar: [], hits: n ? [{ corrected }] : [] })
const none = (similar = 0): SearchSnapshot => ({ rows: [], similar: Array(similar).fill(0), hits: [] })

function setup() {
  const sent: EventData[] = []
  let t = 0
  const log = createSearchLog(
    (event, data) => {
      expect(event).toBe(SEARCH_EVENT)
      sent.push(data)
    },
    () => t,
  )
  return { log, sent, wait: (ms: number) => (t += ms) }
}

describe("part search log", () => {
  it("sends one event per search, with the last query typed and the part picked", () => {
    const { log, sent } = setup()
    log.typed("palette", "w", found(40))
    log.typed("palette", "ws28", found(3))
    log.typed("palette", "WS2812", found(2))
    expect(sent).toEqual([])
    log.picked("palette", "ws2812b", 1)
    expect(sent).toEqual([{ via: "palette", query: "ws2812", results: 2, outcome: "picked", part: "ws2812b", rank: 2 }])
  })

  it("records a query with nothing found and what the student did next", () => {
    const { log, sent } = setup()
    log.typed("palette", "sim800l", none(2))
    log.ended("palette", "requested")
    log.typed("quick", "hx711", none())
    log.ended("quick", "closed")
    expect(sent).toEqual([
      { via: "palette", query: "sim800l", results: 0, similar: 2, outcome: "requested" },
      { via: "quick", query: "hx711", results: 0, similar: 0, outcome: "closed" },
    ])
  })

  it("ends a search typed over with another word, and one cleared", () => {
    const { log, sent } = setup()
    log.typed("palette", "relay modul", none())
    log.typed("palette", "relay", found(4))
    log.typed("palette", "led", found(9))
    log.typed("palette", "", found(0))
    expect(sent.map((d) => [d.query, d.outcome])).toEqual([
      ["relay", "retyped"],
      ["led", "cleared"],
    ])
  })

  it("marks a forgiven typo and a query that names a tool", () => {
    const { log, sent } = setup()
    log.typed("palette", "potentiometr", found(1, true))
    log.ended("palette", "closed")
    log.typed("palette", "oscilloscope", none())
    log.ended("palette", "closed")
    expect(sent[0]).toMatchObject({ corrected: true })
    expect(sent[1]).toMatchObject({ hint: "tool", results: 0 })
  })

  it("on leaving the page, says whether the student left right after searching", () => {
    const { log, sent, wait } = setup()
    log.typed("palette", "nrf24", none())
    wait(5_000)
    log.left()
    log.typed("palette", "lcd", found(5))
    wait(LEFT_WITHIN_MS + 1)
    log.left()
    expect(sent.map((d) => [d.outcome, d.left])).toEqual([
      ["abandoned", true],
      ["abandoned", false],
    ])
  })

  it("ignores what another surface ends, and cuts long queries", () => {
    const { log, sent } = setup()
    log.typed("quick", "x".repeat(200), none())
    log.ended("palette", "closed")
    log.picked("palette", "led", 0)
    expect(sent).toEqual([])
    log.ended("quick", "closed")
    expect(String(sent[0].query)).toHaveLength(MAX_QUERY)
  })
})
