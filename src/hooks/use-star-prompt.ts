import * as React from "react"
import { toast } from "sonner"
import { addRunning, askForStar, RAN_ENOUGH_MS, starSettled, type StarReason } from "@/lib/star"

const TICK_MS = 1000
/** The toast that reports the success itself is read first. */
const AFTER_SUCCESS_MS = 5000
const SHOWN_MS = 20_000

function ask(reason: StarReason) {
  askForStar(reason, ({ open, dismissed }) =>
    toast("Is εmul useful to you?", {
      description: "It is free and open source. A star on GitHub helps others find it.",
      duration: SHOWN_MS,
      closeButton: true,
      action: { label: "Star on GitHub", onClick: open },
      onDismiss: dismissed,
      onAutoClose: dismissed,
    }),
  )
}

let waiting = 0

/** Something the user set out to do worked: the ask follows, unless this browser has had it. */
export function praise(reason: Exclude<StarReason, "ran">) {
  if (navigator.webdriver || starSettled()) return
  window.clearTimeout(waiting)
  waiting = window.setTimeout(() => ask(reason), AFTER_SUCCESS_MS)
}

/** The same ask once benches have run long enough here, over every visit, with the page in sight. */
export function useStarPrompt(running: boolean) {
  React.useEffect(() => {
    if (!running || navigator.webdriver || starSettled()) return
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return
      if (addRunning(TICK_MS) < RAN_ENOUGH_MS) return
      window.clearInterval(timer)
      ask("ran")
    }, TICK_MS)
    return () => window.clearInterval(timer)
  }, [running])
}
