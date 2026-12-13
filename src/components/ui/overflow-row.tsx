import * as React from "react"
import { EllipsisIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

const MORE_WIDTH = 28

type Props = {
  children: React.ReactNode
  leadMin?: number
  label?: string
  className?: string
}

export function OverflowRow({ children, leadMin, label = "More controls", className }: Props) {
  const all = React.Children.toArray(children).filter(React.isValidElement)
  const lead = leadMin === undefined ? undefined : all[0]
  const items = leadMin === undefined ? all : all.slice(1)
  const row = React.useRef<HTMLDivElement>(null)
  const probe = React.useRef<HTMLDivElement>(null)
  const [fit, setFit] = React.useState(items.length)

  React.useLayoutEffect(() => {
    const measure = () => {
      const r = row.current
      const p = probe.current
      if (!r || !p) return
      const style = getComputedStyle(r)
      const gap = parseFloat(style.columnGap) || 0
      const avail = r.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0) - (lead !== undefined ? (leadMin ?? 0) + gap : 0)
      const widths = [...p.children].map((c) => c.getBoundingClientRect().width)
      const total = widths.reduce((sum, w, i) => sum + w + (i ? gap : 0), 0)
      if (total <= avail) return setFit(widths.length)
      let used = 0
      let n = 0
      for (; n < widths.length; n++) {
        const next = used + (n ? gap : 0) + widths[n]
        if (next + gap + MORE_WIDTH > avail) break
        used = next
      }
      setFit(n)
    }
    measure()
    const seen = new ResizeObserver(measure)
    if (row.current) seen.observe(row.current)
    if (probe.current) seen.observe(probe.current)
    return () => seen.disconnect()
  })

  const shown = items.slice(0, fit)
  const hidden = items.slice(fit)
  return (
    <div ref={row} data-slot="overflow-row" className={cn("relative flex h-8 shrink-0 flex-nowrap items-center gap-2 overflow-hidden border-b px-2", className)}>
      <div ref={probe} aria-hidden inert className="pointer-events-none invisible absolute top-0 left-0 flex flex-nowrap items-center gap-[inherit]">
        {items.map((item, i) => (
          <div key={item.key ?? i} className="flex shrink-0 items-center">
            {item}
          </div>
        ))}
      </div>
      {lead !== undefined && (
        <div className="flex min-w-0 flex-1 items-center" style={{ minWidth: leadMin }}>
          {lead}
        </div>
      )}
      {lead === undefined && <div className="flex-1 empty:hidden" />}
      {shown.map((item, i) => (
        <div key={item.key ?? i} className="flex shrink-0 items-center">
          {item}
        </div>
      ))}
      {hidden.length > 0 && (
        <Popover>
          <PopoverTrigger render={<Button variant="ghost" size="icon-xs" className="shrink-0" aria-label={label} />}>
            <EllipsisIcon />
          </PopoverTrigger>
          <PopoverContent className="flex w-max flex-col items-stretch gap-2">
            {hidden.map((item, i) => (
              <div key={item.key ?? i} className="flex items-center">
                {item}
              </div>
            ))}
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}
