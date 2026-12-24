import * as React from "react"
import { EmulLoader } from "@/components/ui/emul-loader"

const SHOW_AFTER_MS = 300

export function BenchLoading() {
  const [shown, setShown] = React.useState(false)
  React.useEffect(() => {
    const timer = setTimeout(() => setShown(true), SHOW_AFTER_MS)
    return () => clearTimeout(timer)
  }, [])
  if (!shown) return null
  return (
    <div data-slot="bench-loading" role="status" className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
      <div className="flex flex-col items-center gap-1 rounded-xl border bg-background px-6 pt-3 pb-4 text-sm text-muted-foreground shadow-md">
        <EmulLoader className="size-20" />
        Loading the board…
      </div>
    </div>
  )
}
