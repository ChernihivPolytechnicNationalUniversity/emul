import { toast } from "sonner"

const NOTICE = "updating-schematic"
const NOTICE_WITHIN_MS = 500
const FRAME_WITHIN_MS = 100
const DRAWING_WITHIN_MS = 1000
const INPUT = ["pointerdown", "mousedown", "click", "dblclick", "contextmenu", "keydown", "beforeinput", "cut", "paste", "drop"]

const isOnScreen = () => typeof document !== "undefined" && document.visibilityState === "visible"

const nextFrame = () =>
  new Promise<void>((resolve) => {
    const late = setTimeout(resolve, FRAME_WITHIN_MS)
    requestAnimationFrame(() => {
      clearTimeout(late)
      resolve()
    })
  })

async function painted() {
  const giveUpAt = performance.now() + NOTICE_WITHIN_MS
  while (!document.querySelector(`[data-testid="${NOTICE}"][data-mounted="true"]`) && performance.now() < giveUpAt) await nextFrame()
  await nextFrame()
  await nextFrame()
}

const isDownloadByThePage = (e: Event) => !e.isTrusted && e.target instanceof HTMLAnchorElement && e.target.hasAttribute("download")

const swallow = (e: Event) => {
  if (isDownloadByThePage(e)) return
  e.preventDefault()
  e.stopImmediatePropagation()
}

type Update = { drawing?: object; noDrawingCame?: ReturnType<typeof setTimeout> }

const holding = new Set<Update>()

function holdThePage(): Update {
  const update: Update = {}
  if (!holding.size) for (const type of INPUT) window.addEventListener(type, swallow, { capture: true, passive: false })
  holding.add(update)
  toast.loading("Updating the schematic…", { id: NOTICE, testId: NOTICE, style: { transition: "none" } })
  return update
}

function letGoOf(updates: readonly Update[]) {
  if (!holding.size) return
  for (const update of updates) {
    clearTimeout(update.noDrawingCame)
    holding.delete(update)
  }
  if (holding.size) return
  for (const type of INPUT) window.removeEventListener(type, swallow, { capture: true })
  toast.dismiss(NOTICE)
}

export async function isUp(drawing: object) {
  const itsUpdates = [...holding].filter((update) => update.drawing === drawing)
  if (!itsUpdates.length) return
  if (isOnScreen()) {
    await nextFrame()
    await nextFrame()
  }
  letGoOf(itsUpdates)
}

type Updated = { doc?: object } | null

export async function whileUpdating<T extends Updated>(update: () => T): Promise<T> {
  if (!isOnScreen()) return update()
  const mine = holdThePage()
  try {
    await painted()
    const result = update()
    mine.drawing = result?.doc
    return result
  } finally {
    if (mine.drawing) mine.noDrawingCame = setTimeout(() => letGoOf([mine]), DRAWING_WITHIN_MS)
    else letGoOf([mine])
  }
}
