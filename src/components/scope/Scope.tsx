import * as React from "react"
import { DownloadIcon, PauseIcon, PinIcon, PlayIcon, Settings2Icon, XIcon } from "lucide-react"
import { useThemeName } from "@/components/field/field-palette"
import { cn } from "@/lib/utils"
import { OverflowRow } from "@/components/ui/overflow-row"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatSI } from "@/sim/units"
import { ScopeSettings } from "./ScopeSettings"
import { axisPair, configuredChannels, preTrigger, type ChannelOptions, type ScopeOptions } from "./scope-options"
import { Phosphor } from "./phosphor"
import { columnAt, paintScope, pendingSamples, triggerEdge, screenSamples, scopePalette, type Screen } from "./screen"
import { TIMEBASES } from "./timebase"
import type { TraceStore } from "./trace-store"

const DIVISIONS = 10

export type ScopeChannel = {
  id: string
  /** What the channel is across, e.g. "R1.2 → ground". */
  label: string
  color: string
  display?: ChannelOptions
  /** Latest instantaneous reading, if the probe is on a live net. */
  value?: number
  /** The probe being placed rather than a held channel. */
  live?: boolean
  /** A watched bus's probe ("I2C1"): it goes with the bus, from the Bus tab, not from here. */
  bus?: string
}

/**
 * Sweep the beam freely; hold the screen on a selected trigger edge; arm once
 * and freeze on the next edge (single shot); or plot channel 1 against 2.
 */
export type ScopeMode = "sweep" | "trigger" | "single" | "xy"

type ScopeProps = React.ComponentProps<"div"> & {
  store: TraceStore
  channels: ScopeChannel[]
  window: number
  onWindowChange: (seconds: number) => void
  mode: ScopeMode
  onModeChange: (mode: ScopeMode) => void
  options: ScopeOptions
  onOptionsChange: (options: ScopeOptions) => void
  running?: boolean
  canHold: boolean
  onHold: () => void
  onRelease: (id: string) => void
}

const MODES: { value: ScopeMode; label: string; hint: string }[] = [
  { value: "sweep", label: "Sweep", hint: "Free-running: the beam sweeps and redraws as time passes" },
  { value: "trigger", label: "Trig", hint: "Hold the screen on the last matching trigger edge" },
  { value: "single", label: "Single", hint: "Arm, then freeze the screen on the next matching edge of the trigger channel — for a one-off event" },
  { value: "xy", label: "XY", hint: "Plot two channels selected in Settings, with a fading trail" },
]

/**
 * How the trace is lit. The beam is what the sweep looks like on an analogue scope: a bright
 * spot with the trace fading behind it, drawn at 60 fps with the spot advancing steadily
 * between the worker's batches rather than jumping when they land.
 */
type Beam = {
  /** Newest bucket index (absolute, since the store's epoch) the display has revealed. */
  revealed: number
  /** Buckets per real millisecond, estimated from the batches as they arrive. */
  rate: number
  lastNewest: number
  lastAt: number
  frameAt: number
  bucket: number
}

// Instantaneous readings change in the toolbar even on Hold. They do not
// affect a trace, so a stationary screen needs no new exposure for them.
function sameScreen(a: Screen, b: Screen) {
  return a.idle === b.idle && a.theme === b.theme && a.hidden === b.hidden && a.frozen === b.frozen && a.shot === b.shot &&
    a.mode === b.mode && a.win === b.win && a.split === b.split && a.trigId === b.trigId &&
    a.trigger === b.trigger && a.settings === b.settings && a.hover === b.hover && a.cursor === b.cursor &&
    a.channels.length === b.channels.length && a.channels.every((c, i) => {
      const other = b.channels[i]
      return c.id === other.id && c.label === other.label && c.color === other.color && c.display === other.display
    })
}

/** Comma-separated text of everything the store holds: time, then each channel's trough and peak. */
function toCSV(store: TraceStore, channels: ScopeChannel[]) {
  const ids = channels.filter((c) => store.has(c.id))
  const len = store.length
  const lines = [["t (s)", ...ids.flatMap((c) => [`${c.label} min (V)`, `${c.label} max (V)`])].join(",")]
  for (let i = 0; i < len; i++) {
    const t = store.end - (len - i) * store.bucket
    const row = [t.toPrecision(9)]
    for (const c of ids) {
      const s = store.at(c.id, i)
      row.push(s ? s[0].toPrecision(6) : "", s ? s[1].toPrecision(6) : "")
    }
    lines.push(row.join(","))
  }
  return lines.join("\n")
}

/**
 * An oscilloscope over the probes on the field. Each column is a bucket of solver steps drawn
 * as a bar from trough to peak, so a spike one step wide still shows. Vertical scale follows
 * the signal, shared or one per channel. Free-running, the beam sweeps across and redraws the
 * trace as time passes; triggered, the screen holds the last matching edge of the trigger
 * channel at the chosen pre-trigger position; single shot, it arms and freezes on the next one.
 * Hovering reads the trace out; a click plants a cursor to measure from.
 */
export function Scope({
  store,
  channels: probes,
  window: win,
  onWindowChange,
  mode,
  onModeChange,
  options,
  onOptionsChange,
  running = true,
  canHold,
  onHold,
  onRelease,
  className,
  style,
  ...props
}: ScopeProps) {
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const themeName = useThemeName()
  const palette = React.useRef<Screen["theme"]>(undefined)
  React.useLayoutEffect(() => {
    if (canvas.current?.parentElement) palette.current = scopePalette(canvas.current.parentElement, themeName)
  }, [themeName])
  /** The screen frozen by the hold button or a single shot; the live store keeps filling behind it. */
  const [frozen, setFrozen] = React.useState<TraceStore | null>(null)
  const [settingsOpen, setSettingsOpen] = React.useState(false)
  const { beam: settings, split, trigger } = options
  const channels = configuredChannels(probes, options)
  const traces = mode === "xy" ? axisPair(channels, options.axes) : channels
  const timeZoom = mode === "xy" ? 1 : settings.zoom
  const timeLabel = (t: number) => formatSI(t / DIVISIONS / timeZoom, "s", timeZoom === 1 ? 0 : 2) + "/div"
  const trigId = channels.find(c => c.id === trigger.source)?.id ?? channels[0]?.id ?? null
  const changeMode = (next: ScopeMode) => {
    setFrozen(null)
    onModeChange(next)
  }
  const changeOptions = (next: ScopeOptions) => {
    if (mode === "single" && next.trigger !== trigger) setFrozen(null)
    onOptionsChange(next)
  }

  // The frame loop reads the latest props through a ref; re-rendering must not restart it.
  const latest = React.useRef({ channels: traces, win, mode, frozen, split, trigId, trigger, settings, running })
  React.useEffect(() => {
    latest.current = { channels: traces, win, mode, frozen, split, trigId, trigger, settings, running }
  }, [traces, win, mode, frozen, split, trigId, trigger, settings, running])
  const beam = React.useRef<Beam>({ revealed: -1, rate: 0, lastNewest: -1, lastAt: 0, frameAt: 0, bucket: 0 })
  /** Single shot: the absolute bucket the scope was armed at, so only a later edge fires it. */
  const armed = React.useRef<number>(-1)
  /** The bucket (from the oldest kept) the shot was taken on, in the frozen store. */
  const shot = React.useRef<number>(-1)
  /** Hover position in canvas pixels, and the planted cursor's column. */
  const hover = React.useRef<{ x: number; y: number } | null>(null)
  const cursor = React.useRef<number | null>(null)
  const heldPosition = React.useRef(0)
  const auto = React.useRef({ edge: -1, at: 0 })

  // Each batch from the worker updates the beam's speed estimate; the frame loop does the rest.
  React.useEffect(() => {
    const onBatch = () => {
      const b = beam.current
      const now = performance.now()
      const newest = store.bucket > 0 ? Math.round(store.end / store.bucket) - 1 : -1
      if (store.bucket !== b.bucket || newest < b.lastNewest) {
        b.bucket = store.bucket
        b.revealed = b.lastNewest = newest
        b.rate = 0
        if (armed.current > newest) armed.current = Math.max(0, newest)
      }
      if (newest < 0) return
      if (b.lastNewest >= 0 && newest > b.lastNewest && now > b.lastAt) {
        const rate = (newest - b.lastNewest) / (now - b.lastAt)
        b.rate = b.rate > 0 ? b.rate + (rate - b.rate) * 0.3 : rate
      }
      // Only animate time we actually have samples for. Leave at most one
      // worker batch to play out so lag cannot build up during a heavy frame.
      const batch = Math.max(0, newest - b.lastNewest)
      b.revealed = Math.max(b.revealed, newest - Math.min(batch, store.length - 1))
      b.lastNewest = newest
      b.lastAt = now
    }
    onBatch()
    return store.subscribe(onBatch)
  }, [store])

  // Arming: switching to single, or running again after a shot, waits for an edge newer than now.
  React.useEffect(() => {
    if (mode !== "single" || frozen) return
    shot.current = -1
    armed.current = store.bucket > 0 ? Math.round(store.end / store.bucket) : 0
  }, [mode, frozen, store, trigger, trigId])

  // The shot itself is taken as batches land, not in the frame loop: a background tab gets a
  // frame a second, and the edge must be caught while it is still in the store.
  React.useEffect(() => {
    if (mode !== "single" || frozen || trigId === null) return
    const onBatch = () => {
      if (armed.current < 0 || !store.has(trigId) || store.bucket <= 0) return
      const n = screenSamples(store, win)
      const pre = preTrigger(n, trigger)
      const len = store.length
      if (len < n) return
      // Everything since arming is searched, not just the last screens: batches land late in
      // a background tab, and the edge must still be found wherever it sits in the store.
      const base = Math.round(store.end / store.bucket) - len
      const from = Math.min(len, Math.max(1, armed.current - base))
      const edge = triggerEdge(store, trigId, from, len, n - pre, true, trigger)
      if (edge < 0) return
      armed.current = -1
      heldPosition.current = 0
      shot.current = edge
      setFrozen(store.clone())
    }
    onBatch()
    return store.subscribe(onBatch)
  }, [store, mode, frozen, trigId, trigger, win])

  // A planted cursor measures a trace; with none left it has nothing to measure.
  React.useEffect(() => {
    if (channels.length === 0) cursor.current = null
  }, [channels.length])

  const toggleHold = () => {
    const b = beam.current
    heldPosition.current = pendingSamples(store.length, screenSamples(store, win), settings.persistence, b.lastNewest - b.revealed)
    setFrozen(frozen ? null : store.clone())
  }
  const exportCSV = React.useCallback(() => {
    const src = frozen ?? store
    const url = URL.createObjectURL(new Blob([toCSV(src, channels)], { type: "text/csv" }))
    const a = document.createElement("a")
    a.href = url
    a.download = "scope.csv"
    a.click()
    URL.revokeObjectURL(url)
  }, [store, frozen, channels])

  React.useEffect(() => {
    const display = new Phosphor()
    let raf = 0
    let previous: Screen | null = null
    let lastVersion = -1
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      const el = canvas.current
      const ctx = el?.getContext("2d")
      if (!el || !ctx) return
      const { channels, win, mode, frozen, split, trigId, trigger, settings, running } = latest.current
      const src = frozen ?? store
      const b = beam.current
      const dt = b.frameAt ? Math.max(0, now - b.frameAt) : 0
      b.frameAt = now
      if (b.lastNewest >= 0) b.revealed = Math.min(b.lastNewest, b.revealed + b.rate * dt)
      const moving = mode === "sweep" || mode === "xy"
      const pending = pendingSamples(src.length, screenSamples(src, win), settings.persistence, b.lastNewest - b.revealed)
      const hidden = moving ? (frozen ? heldPosition.current : pending) : 0
      const dpr = window.devicePixelRatio || 1
      const w = el.clientWidth
      const h = el.clientHeight
      if (!w || !h) return
      const width = Math.round(w * dpr)
      const height = Math.round(h * dpr)
      if (el.width !== width || el.height !== height) {
        el.width = width
        el.height = height
        previous = null
      }
      const sweepMs = b.rate > 0 ? screenSamples(src, win) / b.rate : Infinity
      const next = { theme: palette.current, idle: !running, channels, win, mode, split, trigId, trigger, settings, frozen: !!frozen, hidden, sweepMs, auto: auto.current, shot: shot.current, hover: hover.current, cursor: cursor.current }
      if (previous && lastVersion === src.version && sameScreen(previous, next)) return
      previous = next
      lastVersion = src.version
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      paintScope(ctx, w, h, display, src, previous)
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      display.dispose()
    }
  }, [store])

  return (
    <div data-slot="scope" className={cn("relative flex min-h-0 flex-1 flex-col bg-card text-card-foreground", className)} style={style} {...props}>
      <OverflowRow leadMin={112} label="More scope controls">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {channels.map((c) => (
            <span
              key={c.id}
              className="flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-1.5 text-[0.6875rem] tabular-nums"
              style={{ borderColor: c.color, opacity: c.display.hidden && mode !== "xy" ? 0.5 : 1 }}
            >
              <span className="size-2 rounded-full" style={{ background: c.color }} />
              <span className="max-w-40 truncate font-mono text-muted-foreground">{c.label}</span>
              {/* Fixed to the widest reading ("-999.99 mV"), so the chip does not jitter as the value moves. */}
              {c.value !== undefined && <span className="w-[10ch] text-right font-mono whitespace-pre">{formatSI(c.value, "V")}</span>}
              {c.live ? (
                <Tooltip>
                  <TooltipTrigger
                    render={<Button variant="ghost" size="icon-xs" className="-mr-1 size-5" disabled={!canHold} onClick={onHold} aria-label="Hold as channel" />}
                  >
                    <PinIcon />
                  </TooltipTrigger>
                  <TooltipContent>{canHold ? "Keep this probe as a channel and free the probe" : "All channels in use"}</TooltipContent>
                </Tooltip>
              ) : (
                <Button variant="ghost" size="icon-xs" className="-mr-1 size-5" onClick={() => onRelease(c.id)} aria-label="Remove channel">
                  <XIcon />
                </Button>
              )}
            </span>
          ))}
          {channels.length === 0 && <span className="truncate text-[0.6875rem] text-muted-foreground" title="Put the probe (M) on a point to get a trace.">Put the probe (M) on a point to get a trace.</span>}
          {mode === "xy" && channels.length === 1 && (
            <span className="text-[0.6875rem] text-muted-foreground">XY needs two channels: hold this one, then probe the second.</span>
          )}
        </div>
        {(mode === "trigger" || mode === "single") && channels.length > 1 && (
          <Select value={trigId ?? ""} items={channels.map((c) => ({ value: c.id, label: c.label }))} onValueChange={(v) => v !== null && changeOptions({ ...options, trigger: { ...trigger, source: v } })}>
            <SelectTrigger size="sm" className="h-6 w-48 text-[0.6875rem]" aria-label="Trigger channel">
              <span className="text-muted-foreground">Trig on</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {channels.map((c) => (
                <SelectItem key={c.id} value={c.id} className="font-mono text-xs">
                  <span className="mr-1.5 inline-block size-2 rounded-full" style={{ background: c.color }} />
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Select value={String(win)} items={TIMEBASES.map((t) => ({ value: String(t), label: timeLabel(t) }))} onValueChange={(v) => v !== null && onWindowChange(Number(v))}>
          <SelectTrigger size="sm" className="h-6 w-24 text-[0.6875rem] tabular-nums" aria-label="Timebase">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {TIMEBASES.map((t) => (
              <SelectItem key={t} value={String(t)} className="text-xs tabular-nums">
                {timeLabel(t)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ToggleGroup
          size="sm"
          variant="outline"
          spacing={0}
          value={[mode]}
          onValueChange={(v) => {
            const next = (v as ScopeMode[])[0]
            if (!next) return
            // A frozen screen belongs to the mode it was taken in.
            changeMode(next)
          }}
          aria-label="Display mode"
        >
          {MODES.map((m) => (
            <Tooltip key={m.value}>
              <TooltipTrigger render={<ToggleGroupItem value={m.value} className="h-6 px-2 text-[0.6875rem] aria-pressed:bg-primary aria-pressed:text-primary-foreground" />}>{m.label}</TooltipTrigger>
              <TooltipContent>{m.hint}</TooltipContent>
            </Tooltip>
          ))}
        </ToggleGroup>
        {mode !== "xy" && <Tooltip>
          <TooltipTrigger
            render={<Button variant={split ? "default" : "outline"} size="xs" className="h-6 px-2 text-[0.6875rem]" onClick={() => changeOptions({ ...options, split: !split })} aria-pressed={split} aria-label="Separate vertical scales" />}
          >
            Split
          </TooltipTrigger>
          <TooltipContent>{split ? "Back to one vertical scale for all channels" : "Give each channel its own vertical scale, so a ripple next to a rail still shows"}</TooltipContent>
        </Tooltip>}
        <Tooltip>
          <TooltipTrigger render={<Button variant={frozen ? "default" : "outline"} size="icon-xs" className="h-6" onClick={toggleHold} aria-label={frozen ? "Run" : "Hold"} />}>
            {frozen ? <PlayIcon /> : <PauseIcon />}
          </TooltipTrigger>
          <TooltipContent>{frozen ? (mode === "single" ? "Arm again" : "Follow the live trace again") : "Freeze the screen; the simulation keeps running"}</TooltipContent>
        </Tooltip>
        <Button variant={settingsOpen ? "default" : "outline"} size="xs" className="h-6 gap-1 text-[0.6875rem]"
          aria-label="Oscilloscope settings" aria-expanded={settingsOpen} onClick={() => setSettingsOpen(open => !open)}>
          <Settings2Icon /> Settings
        </Button>
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-xs" className="h-6" onClick={exportCSV} disabled={channels.length === 0} aria-label="Export CSV" />}>
            <DownloadIcon />
          </TooltipTrigger>
          <TooltipContent>Save everything the scope holds as CSV (time, and each channel's trough and peak per sample)</TooltipContent>
        </Tooltip>
      </OverflowRow>
      <div className="@container relative flex min-h-0 flex-1 bg-card text-card-foreground">
        <canvas
          ref={canvas}
          aria-label="Oscilloscope display"
          className="block h-full min-w-0 flex-1 cursor-precise"
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            hover.current = { x: e.clientX - r.left, y: e.clientY - r.top }
          }}
          onPointerLeave={() => {
            hover.current = null
          }}
          onClick={(e) => {
            if (mode === "xy") return
            const el = e.currentTarget
            const r = el.getBoundingClientRect()
            const src = frozen ?? store
            const n = screenSamples(src, win)
            const col = columnAt(e.clientX - r.left, r.width, n, settings.zoom)
            if (col < 0) return
            // Click plants the measuring cursor; a click on it takes it away.
            cursor.current = cursor.current === col ? null : col
          }}
        />
        {settingsOpen && (
          <ScopeSettings channels={channels} mode={mode} options={options} onChange={changeOptions} onMode={changeMode}
            onClose={() => setSettingsOpen(false)} />
        )}
      </div>
    </div>
  )
}
