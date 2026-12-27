/**
 * The bottom dock's layout: which instrument tabs sit in which pane, which one each pane shows,
 * whether the dock is split, open, maximised. Pure data and transitions, kept in this browser.
 *
 * One pane by default; the user splits it on purpose ("Split right / Split down" or dropping a tab
 * on the dock's edge) into at most two, as JetBrains does with its bottom-left and bottom-right
 * tool windows. Closed, the dock is a strip of tabs that still carries their badges.
 */

export const DOCK_TABS = ["computer", "logic", "bus", "scope", "graph", "browser", "mqtt", "network"] as const
export type DockTab = (typeof DOCK_TABS)[number]
export const TAB_LABELS: Record<DockTab, string> = { computer: "Computer", logic: "Logic", bus: "Bus", scope: "Scope", graph: "Graph", browser: "Browser", mqtt: "MQTT", network: "Network" }
export const BETA_TABS: ReadonlySet<DockTab> = new Set(["browser", "mqtt", "network"])
export function stripBlocks(tabs: readonly DockTab[]): { beta: boolean; tabs: DockTab[] }[] {
  const blocks: { beta: boolean; tabs: DockTab[] }[] = []
  for (const tab of tabs) {
    const beta = BETA_TABS.has(tab)
    const last = blocks.at(-1)
    if (last?.beta === beta) last.tabs.push(tab)
    else blocks.push({ beta, tabs: [tab] })
  }
  return blocks
}
export const BETA_NOTE = "The network simulation is still being worked on and may differ from real hardware."
export type SplitDirection = "right" | "down"
export type Pane = 0 | 1

export type DockLayout = {
  /** Open: the panes show. Closed: only the strip of tabs. */
  open: boolean
  /** Tabs in each pane, in strip order. The second pane is empty unless split. */
  panes: readonly [readonly DockTab[], readonly DockTab[]]
  /** The tab each pane shows. */
  active: readonly [DockTab, DockTab | null]
  /** Where the second pane goes. */
  direction: SplitDirection
  /** The first pane's share of the dock, while split. */
  ratio: number
  /** The dock takes the field's whole column; the bench folds away until restored. */
  maximized: boolean
  /** Height while open and not maximised, in CSS pixels (the window may hold it to less). */
  height: number
}

export const MIN_HEIGHT = 120
export const DEFAULT_HEIGHT = 240
const MAX_STORED_HEIGHT = 2000

export const RATIO_MIN = 0.2
export const RATIO_MAX = 0.8

export const DEFAULT_LAYOUT: DockLayout = {
  open: false,
  panes: [[...DOCK_TABS], []],
  active: ["computer", null],
  direction: "right",
  ratio: 0.5,
  maximized: false,
  height: DEFAULT_HEIGHT,
}

export const isSplit = (l: DockLayout) => l.panes[1].length > 0

export function paneOf(l: DockLayout, tab: DockTab): Pane {
  return l.panes[1].includes(tab) ? 1 : 0
}

/** The tabs on screen right now: none while closed, one per pane while open. */
export function visibleTabs(l: DockLayout): DockTab[] {
  if (!l.open) return []
  return isSplit(l) && l.active[1] ? [l.active[0], l.active[1]] : [l.active[0]]
}

export const isVisible = (l: DockLayout, tab: DockTab) => visibleTabs(l).includes(tab)

/** Open the dock on `tab`, in whichever pane holds it. */
export function show(l: DockLayout, tab: DockTab): DockLayout {
  const p = paneOf(l, tab)
  return { ...l, open: true, active: withActive(l.active, p, tab) }
}

/**
 * Take `tab` off the screen. With one pane that closes the dock; split, the pane it was in folds
 * into the other, so a key that toggles an instrument never leaves an empty half behind.
 */
export function hide(l: DockLayout, tab: DockTab): DockLayout {
  if (!isVisible(l, tab)) return l
  if (!isSplit(l)) return { ...l, open: false, maximized: false }
  return unsplit(l, paneOf(l, tab) === 0 ? 1 : 0)
}

export function toggle(l: DockLayout, tab: DockTab): DockLayout {
  return isVisible(l, tab) ? hide(l, tab) : show(l, tab)
}

/** Put `tab` in a pane of its own beside (or under) the rest. A lone tab has nothing to split from. */
export function splitWith(l: DockLayout, tab: DockTab, direction: SplitDirection): DockLayout {
  if (isSplit(l)) {
    // Already two panes: the tab moves to the other one, and the split turns the way asked.
    const moved = paneOf(l, tab) === 1 ? l : moveTo(l, tab, 1)
    return { ...moved, open: true, direction, active: withActive(moved.active, 1, tab) }
  }
  const rest = l.panes[0].filter((t) => t !== tab)
  if (rest.length === 0) return l
  const first = l.active[0] !== tab ? l.active[0] : rest[0]!
  return { ...l, open: true, direction, panes: [rest, [tab]], active: [first, tab] }
}

/**
 * Show `tab` without hiding `keep` (Logic beside the Bus tab a row was picked in): `tab` already on
 * screen stays as it is; split, it goes to the pane `keep` is not in; one pane, it is split off,
 * to the right or, in a narrow dock, below. The split was asked for (a double click, Enter): it is kept.
 */
export function revealBeside(l: DockLayout, tab: DockTab, keep: DockTab, direction: SplitDirection = "right"): DockLayout {
  if (isVisible(l, tab)) return l
  if (!isVisible(l, keep) || tab === keep) return show(l, tab)
  if (!isSplit(l)) return splitWith(show(l, keep), tab, direction)
  const other: Pane = paneOf(l, keep) === 0 ? 1 : 0
  const moved = paneOf(l, tab) === other ? l : moveTo(l, tab, other)
  return { ...moved, open: true, active: withActive(moved.active, other, tab) }
}

/** Move `tab` to the other pane; a pane left empty closes the split. */
export function moveToOther(l: DockLayout, tab: DockTab): DockLayout {
  if (!isSplit(l)) return l
  return moveTo(l, tab, paneOf(l, tab) === 0 ? 1 : 0)
}

/** One pane again: every tab back in the strip, `keep` (the pane whose tab stays shown) leading. */
export function unsplit(l: DockLayout, keep: Pane = 0): DockLayout {
  if (!isSplit(l)) return l
  const shown = l.active[keep] ?? l.active[0]
  const tabs = ordered([...l.panes[0], ...l.panes[1]])
  return { ...l, panes: [tabs, []], active: [shown, null] }
}

export function setRatio(l: DockLayout, ratio: number): DockLayout {
  return { ...l, ratio: clampRatio(ratio) }
}

export function setHeight(l: DockLayout, height: number): DockLayout {
  return { ...l, height: clampHeight(height) }
}

export function setOpen(l: DockLayout, open: boolean): DockLayout {
  return { ...l, open, maximized: open && l.maximized }
}

export function toggleMaximized(l: DockLayout): DockLayout {
  return { ...l, open: true, maximized: !l.maximized }
}

function moveTo(l: DockLayout, tab: DockTab, to: Pane): DockLayout {
  const from: Pane = to === 0 ? 1 : 0
  if (!l.panes[from].includes(tab)) return l
  const left = l.panes[from].filter((t) => t !== tab)
  const into = [...l.panes[to], tab]
  if (left.length === 0) {
    // The pane it left is empty: one pane again, showing what moved.
    return { ...l, panes: [ordered(into), []], active: [tab, null] }
  }
  const panes: [DockTab[], DockTab[]] = to === 1 ? [left, into] : [into, left]
  const active: [DockTab, DockTab | null] = [l.active[0], l.active[1]]
  active[to] = tab
  if (active[from] === tab) active[from] = left[0]!
  return { ...l, panes, active: active as DockLayout["active"] }
}

function withActive(active: DockLayout["active"], pane: Pane, tab: DockTab): DockLayout["active"] {
  return pane === 0 ? [tab, active[1]] : [active[0], tab]
}

/** Tabs in the strip's canonical order. */
function ordered(tabs: readonly DockTab[]): DockTab[] {
  return DOCK_TABS.filter((t) => tabs.includes(t))
}

const clampHeight = (h: number) => Math.round(Math.min(MAX_STORED_HEIGHT, Math.max(MIN_HEIGHT, Number.isFinite(h) ? h : DEFAULT_HEIGHT)))
const clampRatio = (r: number) => Math.min(RATIO_MAX, Math.max(RATIO_MIN, Number.isFinite(r) ? r : 0.5))

const isTab = (v: unknown): v is DockTab => typeof v === "string" && (DOCK_TABS as readonly string[]).includes(v)

/**
 * A layout read back from storage, made whole: unknown tabs dropped, missing ones (a tab added in
 * a later version) appended to the first pane, a broken shape replaced by the default.
 */
export function parseLayout(raw: string | null): DockLayout {
  if (!raw) return DEFAULT_LAYOUT
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return DEFAULT_LAYOUT
  }
  if (!v || typeof v !== "object") return DEFAULT_LAYOUT
  const o = v as Record<string, unknown>
  const list = (x: unknown) => (Array.isArray(x) ? x.filter(isTab) : [])
  const panesRaw = Array.isArray(o.panes) ? o.panes : []
  const second = list(panesRaw[1])
  const first = list(panesRaw[0]).filter((t) => !second.includes(t))
  let panes: [DockTab[], DockTab[]] = [first, [...new Set(second)]]
  if (panes[0].length === 0) panes = [ordered(panes[1]), []]
  // A tab a later version brought joins the first pane's strip, at its end: a split stays as it was. One
  // that is not beta stands ahead of the beta tabs there, whose caption would otherwise seem to cover it.
  for (const t of DOCK_TABS) {
    if (panes[0].includes(t) || panes[1].includes(t)) continue
    const end = BETA_TABS.has(t) ? panes[0].length : panes[0].findLastIndex((x) => !BETA_TABS.has(x)) + 1
    panes[0].splice(end, 0, t)
  }
  const activeRaw = Array.isArray(o.active) ? o.active : []
  const a0 = isTab(activeRaw[0]) && panes[0].includes(activeRaw[0]) ? activeRaw[0] : panes[0][0]!
  const a1 = panes[1].length ? (isTab(activeRaw[1]) && panes[1].includes(activeRaw[1]) ? activeRaw[1] : panes[1][0]!) : null
  return {
    open: o.open === true,
    panes: [[...new Set(panes[0])], panes[1]],
    active: [a0, a1],
    direction: o.direction === "down" ? "down" : "right",
    ratio: clampRatio(typeof o.ratio === "number" ? o.ratio : 0.5),
    maximized: o.open === true && o.maximized === true,
    height: clampHeight(typeof o.height === "number" ? o.height : DEFAULT_HEIGHT),
  }
}

export const serializeLayout = (l: DockLayout) => JSON.stringify(l)
