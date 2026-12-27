import { describe, expect, it } from "vitest"
import {
  DEFAULT_LAYOUT,
  hide,
  isSplit,
  moveToOther,
  paneOf,
  parseLayout,
  revealBeside,
  serializeLayout,
  setRatio,
  show,
  splitWith,
  stripBlocks,
  toggle,
  toggleMaximized,
  unsplit,
  visibleTabs,
  type DockLayout,
} from "@/components/dock/dock-layout"

// The bottom dock: tabs by default, a split into two panes only when the user asks for it, and a
// layout that survives a reload whatever the stored shape.

describe("the dock's tabs", () => {
  it("starts closed: a strip of tabs, nothing on screen", () => {
    expect(DEFAULT_LAYOUT.open).toBe(false)
    expect(visibleTabs(DEFAULT_LAYOUT)).toEqual([])
    expect(isSplit(DEFAULT_LAYOUT)).toBe(false)
  })

  it("opens on the tab asked for and shows only that one", () => {
    const l = show(DEFAULT_LAYOUT, "scope")
    expect(l.open).toBe(true)
    expect(visibleTabs(l)).toEqual(["scope"])
  })

  it("toggles: the key that opened an instrument closes the dock again", () => {
    const on = toggle(DEFAULT_LAYOUT, "logic")
    expect(visibleTabs(on)).toEqual(["logic"])
    const off = toggle(on, "logic")
    expect(off.open).toBe(false)
  })

  it("switches tabs when another is asked for while one shows", () => {
    const l = toggle(show(DEFAULT_LAYOUT, "logic"), "scope")
    expect(visibleTabs(l)).toEqual(["scope"])
  })
})

describe("the split", () => {
  const split = splitWith(show(DEFAULT_LAYOUT, "logic"), "scope", "down")

  it("puts the tab in a pane of its own and keeps the first pane's tab", () => {
    expect(isSplit(split)).toBe(true)
    expect(split.direction).toBe("down")
    expect(split.panes[1]).toEqual(["scope"])
    expect(visibleTabs(split)).toEqual(["logic", "scope"])
  })

  it("never makes more than two panes: splitting again moves the tab to the other pane", () => {
    const again = splitWith(split, "computer", "right")
    expect(again.panes[1]).toEqual(["scope", "computer"])
    expect(again.panes[0]).toEqual(["logic", "bus", "graph", "browser", "mqtt", "network"])
    expect(visibleTabs(again)).toEqual(["logic", "computer"])
    expect(again.direction).toBe("right")
  })

  it("splitting the tab the first pane shows hands that pane its next tab", () => {
    const l = splitWith(show(DEFAULT_LAYOUT, "logic"), "logic", "right")
    expect(visibleTabs(l)).toEqual(["computer", "logic"])
  })

  it("cannot split a lone tab off from nothing", () => {
    const one: DockLayout = { ...DEFAULT_LAYOUT, open: true, panes: [["scope"], []], active: ["scope", null] }
    expect(splitWith(one, "scope", "right")).toBe(one)
  })

  it("hiding a tab shown in a split folds its pane into the other, never leaving an empty half", () => {
    const l = hide(split, "scope")
    expect(isSplit(l)).toBe(false)
    expect(l.open).toBe(true)
    expect(visibleTabs(l)).toEqual(["logic"])
    expect(l.panes[0]).toEqual(["computer", "logic", "bus", "scope", "graph", "browser", "mqtt", "network"])
  })

  it("moving the last tab out of a pane closes the split and shows what moved", () => {
    const l = moveToOther(split, "scope")
    expect(isSplit(l)).toBe(false)
    expect(visibleTabs(l)).toEqual(["scope"])
  })

  it("unsplit keeps the chosen pane's tab on screen", () => {
    expect(visibleTabs(unsplit(split, 1))).toEqual(["scope"])
    expect(visibleTabs(unsplit(split, 0))).toEqual(["logic"])
  })

  it("keeps the ratio inside 20…80 %", () => {
    expect(setRatio(split, 0.05).ratio).toBe(0.2)
    expect(setRatio(split, 0.95).ratio).toBe(0.8)
    expect(setRatio(split, Number.NaN).ratio).toBe(0.5)
  })

  it("maximise opens the dock; closing it drops the maximise", () => {
    const max = toggleMaximized(DEFAULT_LAYOUT)
    expect(max.open && max.maximized).toBe(true)
    expect(hide(show(max, "computer"), "computer").maximized).toBe(false)
  })
})

describe("revealBeside: Logic beside the Bus tab", () => {
  const onBus = show(DEFAULT_LAYOUT, "bus")
  it("one pane: Logic splits off, the Bus tab stays on screen", () => {
    const l = revealBeside(onBus, "logic", "bus")
    expect(visibleTabs(l).sort()).toEqual(["bus", "logic"])
    expect(l.direction).toBe("right")
    expect(revealBeside(onBus, "logic", "bus", "down").direction).toBe("down")
  })
  it("split with Logic in Bus's pane: Logic moves to the other pane", () => {
    const split = splitWith(onBus, "scope", "right")
    const l = revealBeside(split, "logic", "bus")
    expect(visibleTabs(l).sort()).toEqual(["bus", "logic"])
    expect(paneOf(l, "logic")).not.toBe(paneOf(l, "bus"))
  })
  it("Logic already on screen: nothing changes", () => {
    const l = revealBeside(onBus, "logic", "bus")
    expect(revealBeside(l, "logic", "bus")).toBe(l)
  })
})

describe("the stored layout", () => {
  it("round-trips", () => {
    const l = setRatio(splitWith(show(DEFAULT_LAYOUT, "logic"), "scope", "down"), 0.3)
    expect(parseLayout(serializeLayout(l))).toEqual(l)
  })

  it("falls back to the default on garbage", () => {
    expect(parseLayout(null)).toEqual(DEFAULT_LAYOUT)
    expect(parseLayout("{nope")).toEqual(DEFAULT_LAYOUT)
    expect(parseLayout("42")).toEqual(DEFAULT_LAYOUT)
  })

  it("drops tabs it does not know and adds tabs a later version brought", () => {
    const l = parseLayout(JSON.stringify({ open: true, panes: [["logic", "radar"], ["scope"]], active: ["radar", "scope"] }))
    expect(l.panes[0]).toEqual(["logic", "computer", "bus", "graph", "browser", "mqtt", "network"])
    expect(l.panes[1]).toEqual(["scope"])
    expect(l.active).toEqual(["logic", "scope"])
  })

  it("a tab in both panes stays in the second only; an empty first pane takes the second's tabs", () => {
    const l = parseLayout(JSON.stringify({ open: true, panes: [["scope"], ["scope", "logic", "computer"]], active: ["scope", "logic"] }))
    expect(isSplit(l)).toBe(false)
    expect(l.panes[0]).toEqual(["computer", "logic", "scope", "bus", "graph", "browser", "mqtt", "network"])
  })

  it("a layout stored before the Bus and Graph tabs gets them at the end of its strip, split or not", () => {
    const one = parseLayout(JSON.stringify({ open: true, panes: [["computer", "logic", "scope"], []], active: ["logic", null] }))
    expect(one.panes).toEqual([["computer", "logic", "scope", "bus", "graph", "browser", "mqtt", "network"], []])
    const two = parseLayout(JSON.stringify({ open: true, panes: [["computer", "logic"], ["scope"]], active: ["logic", "scope"] }))
    expect(two.panes).toEqual([["computer", "logic", "bus", "graph", "browser", "mqtt", "network"], ["scope"]])
    expect(two.active).toEqual(["logic", "scope"])
  })

  it("a layout stored with the beta tabs but without the Graph tab gets it ahead of them, outside their caption", () => {
    const l = parseLayout(JSON.stringify({ open: true, panes: [["computer", "logic", "bus", "scope", "browser", "mqtt", "network"], []], active: ["scope", null] }))
    expect(l.panes).toEqual([["computer", "logic", "bus", "scope", "graph", "browser", "mqtt", "network"], []])
    expect(stripBlocks(l.panes[0]).map((b) => b.beta)).toEqual([false, true])
  })

  it("is never maximised while closed", () => {
    expect(parseLayout(JSON.stringify({ open: false, maximized: true })).maximized).toBe(false)
  })
})

describe("the beta mark of the network tabs", () => {
  it("puts Browser, MQTT and Network under one caption", () => {
    expect(stripBlocks(["computer", "logic", "bus", "scope", "browser", "mqtt", "network"])).toEqual([
      { beta: false, tabs: ["computer", "logic", "bus", "scope"] },
      { beta: true, tabs: ["browser", "mqtt", "network"] },
    ])
  })

  it("marks every run again when the tabs have been reordered", () => {
    expect(stripBlocks(["network", "scope", "browser", "mqtt"]).map((b) => [b.beta, b.tabs.length])).toEqual([[true, 1], [false, 1], [true, 2]])
  })
})
