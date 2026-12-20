import * as React from "react"
import { track } from "@/lib/analytics"
import { FEATURES, type Feature } from "./features"
import { latest, newest, SEEN_KEY, unseen } from "./unseen"

const SETTLE_MS = 1500

function readSeen(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY)
  } catch {
    return null
  }
}

function markSeen(features: readonly Feature[]) {
  const date = newest(features)
  if (!date) return
  try {
    if ((readSeen() ?? "") < date) localStorage.setItem(SEEN_KEY, date)
  } catch {
    return
  }
}

export function useWhatsNew({ ready, quiet, returning }: { ready: boolean; quiet: boolean; returning: boolean }) {
  const [shown, setShown] = React.useState<readonly Feature[]>([])
  const [pending, setPending] = React.useState<readonly Feature[]>([])
  const checked = React.useRef(false)
  const busy = React.useRef(false)

  React.useEffect(() => {
    const onBusy = () => (busy.current = true)
    window.addEventListener("pointerdown", onBusy, true)
    window.addEventListener("keydown", onBusy, true)
    return () => {
      window.removeEventListener("pointerdown", onBusy, true)
      window.removeEventListener("keydown", onBusy, true)
    }
  }, [])

  React.useEffect(() => {
    if (checked.current || !ready) return
    const seen = readSeen()
    if (seen === null && !returning) {
      checked.current = true
      markSeen(latest(FEATURES, new Date()))
      return
    }
    const fresh = unseen(FEATURES, seen, new Date(), returning)
    if (!fresh.length) {
      checked.current = true
      return
    }
    if (quiet) {
      checked.current = true
      setPending(fresh)
      return
    }
    const timer = setTimeout(() => {
      checked.current = true
      if (busy.current) {
        setPending(fresh)
        return
      }
      setShown(fresh)
      track("whats-new-shown", { id: fresh[0].id, count: fresh.length })
    }, SETTLE_MS)
    return () => clearTimeout(timer)
  }, [ready, quiet, returning])

  React.useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== SEEN_KEY || !e.newValue) return
      const seen = e.newValue
      setShown((list) => (list.some((f) => f.date > seen) ? list : []))
      setPending((list) => list.filter((f) => f.date > seen))
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])

  const show = React.useCallback(() => setShown(pending.length ? pending : latest(FEATURES, new Date())), [pending])
  const close = React.useCallback(() => {
    markSeen(shown)
    setShown([])
    setPending([])
  }, [shown])
  return { shown, unread: pending.length > 0, show, close }
}
