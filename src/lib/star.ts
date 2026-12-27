import { track } from "./analytics"
import { REPO_URL } from "./repo"

export type StarPlace = "menubar" | "help" | "prompt"
/** What went well just before the ask. */
export type StarReason = "ran" | "compiled" | "shared"

const KEY = "emul.star"
const RAN_KEY = "emul.star.ran"
/** Running time over every visit, after which the bench has shown what it does: by the clock on the wall, a slow phone waits no longer. */
export const RAN_ENOUGH_MS = 30_000

let settledHere = false
let ranHere = 0

/** Adds to the time this browser has run benches with the page in sight, and says how long that is now. */
export function addRunning(ms: number): number {
  let before = ranHere
  try {
    before = Math.max(before, Number(localStorage.getItem(RAN_KEY)) || 0)
  } catch {
    // Storage off: counted until the page reloads.
  }
  ranHere = before + ms
  try {
    localStorage.setItem(RAN_KEY, String(ranHere))
  } catch {
    // As above.
  }
  return ranHere
}

/** Asked once, or starred already: this browser is not asked again. */
export function starSettled(): boolean {
  if (settledHere) return true
  try {
    return localStorage.getItem(KEY) !== null
  } catch {
    return false
  }
}

function settle(as: "asked" | "clicked") {
  settledHere = true
  try {
    localStorage.setItem(KEY, as)
  } catch {
    // Storage off: not asked again until the page reloads.
  }
}

export function starClicked(place: StarPlace, reason?: StarReason) {
  settle("clicked")
  track("star-click", { place, ...(reason && { reason }) })
}

export type StarAsk = { open: () => void; dismissed: () => void }

/** Shows the ask through `show`, once per browser; its views, dismissals and clicks are counted by reason. */
export function askForStar(reason: StarReason, show: (ask: StarAsk) => void): boolean {
  if (starSettled()) return false
  settle("asked")
  track("star-prompt", { action: "shown", reason })
  let answered = false
  const once = (run: () => void) => () => {
    if (answered) return
    answered = true
    run()
  }
  show({
    open: once(() => {
      starClicked("prompt", reason)
      window.open(REPO_URL, "_blank", "noopener")
    }),
    dismissed: once(() => track("star-prompt", { action: "dismissed", reason })),
  })
  return true
}
