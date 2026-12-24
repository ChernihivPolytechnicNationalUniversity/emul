import * as React from "react"
import { ArrowLeft, ArrowRight, Sparkles } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import type { Feature, FeatureAction } from "./features"

type WhatsNewProps = {
  features: readonly Feature[]
  onClose: () => void
  onAction?: (feature: Feature, action: FeatureAction) => void
}

const formatDate = (iso: string) => new Intl.DateTimeFormat("en", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`))

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches

function Media({ media }: { media: NonNullable<Feature["media"]> }) {
  const video = media.kind === "video" || /\.(webm|mp4)$/i.test(media.src)
  const still = reducedMotion()
  return (
    <div className="flex aspect-[16/10] min-h-0 items-center justify-center overflow-hidden border-b bg-white">
      {video ? (
        <video src={media.src} aria-label={media.alt} className="size-full object-contain" autoPlay={!still} controls={still} muted loop playsInline />
      ) : (
        <img src={media.src} alt={media.alt} className="size-full object-contain" />
      )}
    </div>
  )
}

export function WhatsNew({ features, onClose, onAction }: WhatsNewProps) {
  const [index, setIndex] = React.useState(0)
  const primary = React.useRef<HTMLButtonElement>(null)
  const count = features.length
  const at = Math.min(index, Math.max(count - 1, 0))
  const feature = features[at]
  const last = at === count - 1

  React.useEffect(() => {
    if (count === 0) setIndex(0)
  }, [count])

  const go = (step: number) => setIndex((i) => Math.min(Math.max(i + step, 0), count - 1))

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight") go(1)
    else if (e.key === "ArrowLeft") go(-1)
    else return
    e.preventDefault()
  }

  const act = (action: FeatureAction) => {
    onAction?.(feature, action)
    if ("example" in action) onClose()
  }

  return (
    <Dialog open={count > 0} onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-slot="whats-new" className="flex flex-col gap-0 overflow-hidden p-0 sm:max-w-xl" onKeyDown={onKeyDown} initialFocus={primary}>
        {feature && (
          <>
            {feature.media && <Media key={feature.id} media={feature.media} />}
            <div className="shrink-0 space-y-2 p-5" aria-live="polite">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Badge className="gap-1">
                  <Sparkles data-icon="inline-start" />
                  New
                </Badge>
                <time dateTime={feature.date}>{formatDate(feature.date)}</time>
                {count > 1 && (
                  <span className="ml-auto tabular-nums">
                    {at + 1} / {count}
                  </span>
                )}
              </div>
              <DialogTitle className="text-lg leading-snug">{feature.title}</DialogTitle>
              <DialogDescription className="text-sm leading-relaxed">{feature.text}</DialogDescription>
              {feature.action && (
                <div className="pt-1">
                  {"href" in feature.action ? (
                    <Button
                      size="sm"
                      variant="outline"
                      nativeButton={false}
                      render={<a href={feature.action.href} target="_blank" rel="noopener" onClick={() => feature.action && act(feature.action)} />}
                    >
                      {feature.action.label}
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => feature.action && act(feature.action)}>
                      {feature.action.label}
                    </Button>
                  )}
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2 border-t bg-muted/40 px-5 py-3">
              {count > 1 && (
                <div className="flex gap-1.5" role="tablist" aria-label="Features">
                  {features.map((f, i) => (
                    <button
                      key={f.id}
                      type="button"
                      role="tab"
                      aria-selected={i === at}
                      aria-label={`${i + 1} of ${count}: ${f.title}`}
                      onClick={() => setIndex(i)}
                      className={cn("h-1.5 rounded-full transition-all", i === at ? "w-5 bg-foreground" : "w-1.5 bg-foreground/25 hover:bg-foreground/50")}
                    />
                  ))}
                </div>
              )}
              <div className="ml-auto flex gap-2">
                {at > 0 && (
                  <Button size="sm" variant="ghost" onClick={() => go(-1)}>
                    <ArrowLeft data-icon="inline-start" />
                    Back
                  </Button>
                )}
                {last ? (
                  <Button ref={primary} size="sm" onClick={onClose}>
                    Got it
                  </Button>
                ) : (
                  <Button ref={primary} size="sm" onClick={() => go(1)}>
                    Next
                    <ArrowRight data-icon="inline-end" />
                  </Button>
                )}
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
