/**
 * When a page has nothing left to do by itself: no timer about to run (an autosave waits half a second,
 * a drawing on its way one), no database work under way. What has not happened by then does not happen.
 * Imported before the page starts, so that every timer of the page is known.
 */
const ABOUT_TO_RUN_MS = 1500
const CALM_FRAMES = 6
const GIVE_UP_MS = 15_000

const timers = new Map<number, number>()
let database = 0

const { setTimeout: start, clearTimeout: stop } = window
window.setTimeout = ((run: TimerHandler, ms = 0, ...args: unknown[]) => {
  const id: number = Number(start.call(window, () => {
    timers.delete(id)
    if (typeof run === "function") run(...args)
  }, ms))
  if (ms <= ABOUT_TO_RUN_MS) timers.set(id, ms)
  return id
}) as typeof window.setTimeout
window.clearTimeout = (id) => {
  timers.delete(Number(id))
  stop.call(window, id)
}

function during(work: EventTarget, ...ends: string[]) {
  let under = true
  database += 1
  for (const end of ends) work.addEventListener(end, () => {
    if (under) database -= 1
    under = false
  })
}
const { transaction } = IDBDatabase.prototype
IDBDatabase.prototype.transaction = function (this: IDBDatabase, ...args: Parameters<typeof transaction>) {
  const tx = transaction.apply(this, args)
  during(tx, "complete", "abort")
  return tx
}
const { open } = IDBFactory.prototype
IDBFactory.prototype.open = function (this: IDBFactory, ...args: Parameters<typeof open>) {
  const request = open.apply(this, args)
  during(request, "success", "error")
  return request
}

export async function atRest() {
  const from = performance.now()
  for (let calm = 0; calm < CALM_FRAMES; calm++) {
    await new Promise(requestAnimationFrame)
    if (timers.size || database) calm = -1
    if (performance.now() - from > GIVE_UP_MS) throw new Error(`the page does not come to rest: timers of ${[...timers.values()].join(", ")} ms, ${database} pieces of database work`)
  }
}

/** Something a test lets happen when it wants it to. */
export function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => (open = resolve))
  return { opened, open }
}
