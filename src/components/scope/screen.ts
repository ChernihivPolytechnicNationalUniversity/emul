import { formatSI } from "@/sim/units"
import { SCOPE_COLUMNS } from "./timebase"
import { CAPACITY, type TraceStore } from "./trace-store"
import type { ScopeMode, ScopeChannel } from "./Scope"
import { beamColour, Phosphor, BACKGROUNDS, inkColour, type BeamSettings } from "./phosphor"
import { drawTrail } from "./trajectory"
import { DEFAULT_SCOPE, preTrigger, type TriggerOptions } from "./scope-options"

export { drawTrail }

const DIVISIONS = 10
type Palette = { bg: string; fg: string; grid: string; axis: string; paper: boolean }

function palette(bg: string, paper: boolean): Palette {
  return paper ? { bg, paper, fg: "#344451", grid: "#e1e6e8", axis: "#b1bdc3" } : { bg, paper, fg: "#aec6cc", grid: "#ffffff16", axis: "#ffffff38" }
}

/** Read CSS only when the app theme changes, including while the trace is held. */
export function scopePalette(host: Element, theme: string): Palette {
  const style = getComputedStyle(host)
  return {
    paper: theme !== "dark",
    bg: style.backgroundColor,
    fg: style.color,
    grid: style.getPropertyValue("--border"),
    axis: style.getPropertyValue("--muted-foreground"),
  }
}

function screenPalette(settings: BeamSettings, theme: Palette) {
  if (settings.background === "theme" || !settings.opacity) return theme
  const colour = BACKGROUNDS[settings.background]
  const bg = settings.opacity === 1 ? colour : `color-mix(in srgb, ${colour} ${settings.opacity * 100}%, ${theme.bg})`
  return palette(bg, settings.opacity >= 0.5 ? settings.background === "paper" : theme.paper)
}

export type Screen = {
  theme?: Palette
  idle?: boolean
  channels: ScopeChannel[]
  win: number
  mode: ScopeMode
  split: boolean
  trigId: string | null
  trigger?: TriggerOptions
  settings: BeamSettings
  frozen: boolean
  shot: number
  hidden: number
  sweepMs?: number
  auto?: { edge: number; at: number }
  cursor: number | null
  hover: { x: number; y: number } | null
}

export function screenSamples(store: TraceStore, win: number) {
  return store.bucket > 0 ? Math.max(2, Math.round(win / store.bucket)) : SCOPE_COLUMNS
}

/** The nearest 1-2-5 step at or above `raw`. */
export function niceStep(raw: number) {
  if (!(raw > 0)) return 1
  const p = 10 ** Math.floor(Math.log10(raw))
  const m = raw / p
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p
}

/** A 1-2-5 vertical scale with the range inside it, never touching the edges. */
function verticalScale(vmin: number, vmax: number, eightDivisions = false) {
  if (!(vmin <= vmax)) {
    vmin = -1
    vmax = 1
  }
  if (vmax - vmin < 1e-6) {
    vmin -= 0.5
    vmax += 0.5
  }
  if (eightDivisions) {
    const vdiv = niceStep((vmax - vmin) / 6.5)
    const centre = Math.round((vmin + vmax) / (2 * vdiv)) * vdiv
    return { lo: centre - 4 * vdiv, hi: centre + 4 * vdiv, vdiv }
  }
  const vdiv = niceStep((vmax - vmin) / 4)
  let lo = Math.floor(vmin / vdiv) * vdiv
  let hi = Math.ceil(vmax / vdiv) * vdiv
  if (lo === vmin) lo -= vdiv
  if (hi === vmax) hi += vdiv
  return { lo, hi, vdiv }
}

/** Less swing than this is the solver settling, not a signal; the trigger leaves it alone. */
const TRIGGER_MIN_SWING = 1e-4

/**
 * Where the trace of `id` crossed the trigger level over [from, len),
 * with `after` buckets still to come so the screen past it is full. `oldest` takes the first
 * such edge (a single shot arms and waits); otherwise the newest, as a repeating trigger holds
 * the latest cycle. −1 when there is none.
 */
export function triggerEdge(store: TraceStore, id: string, from: number, len: number, after: number, oldest: boolean, trigger = DEFAULT_SCOPE.trigger) {
  let lo = Infinity
  let hi = -Infinity
  for (let i = from; i < len; i++) {
    const s = store.at(id, i)
    if (!s) continue
    if (s[0] < lo) lo = s[0]
    if (s[1] > hi) hi = s[1]
  }
  if (!(hi > lo) || (trigger.level === null && hi - lo <= TRIGGER_MIN_SWING)) return -1
  const level = trigger.level ?? (lo + hi) / 2
  const last = len - after
  const crosses = (i: number) => {
    const a = store.at(id, i - 1)
    const c = store.at(id, i)
    if (!a || !c) return false
    const before = (a[0] + a[1]) / 2,
      next = (c[0] + c[1]) / 2
    return trigger.falling ? before > level && next <= level : before < level && next >= level
  }
  if (oldest) {
    for (let i = from + 1; i <= last; i++) if (crosses(i)) return i
  } else {
    for (let i = last; i > from; i--) if (crosses(i)) return i
  }
  return -1
}

export { triggerEdge as risingEdge }

/** Text with a backing of the panel colour, so a legend stays legible over a trace. */
function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, align: CanvasTextAlign, color: string, bg: string) {
  const w = ctx.measureText(text).width
  const left = align === "right" ? x - w : align === "center" ? x - w / 2 : x
  ctx.save()
  ctx.globalAlpha = 0.75
  ctx.fillStyle = bg
  ctx.fillRect(left - 2, y - 9, w + 4, 12)
  ctx.globalAlpha = 0.9
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.fillText(text, x, y)
  ctx.restore()
}

function graticule(ctx: CanvasRenderingContext2D, w: number, h: number, cols: number, rows: number, zero: number, palette: Palette) {
  const dx = w / cols
  const dy = h / rows
  const cx = Math.floor(w / 2) + 0.5
  const cy = Math.floor(zero) + 0.5
  ctx.save()
  ctx.lineWidth = 1
  ctx.strokeStyle = palette.grid
  ctx.beginPath()
  for (let i = 0; i <= cols; i++) {
    const x = Math.floor(dx * i) + 0.5
    ctx.moveTo(x, 0)
    ctx.lineTo(x, h)
  }
  for (let i = 0; i <= rows; i++) {
    const y = Math.floor(dy * i) + 0.5
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
  }
  ctx.stroke()
  ctx.beginPath()
  ctx.globalAlpha = 0.52
  ctx.strokeStyle = palette.axis
  ctx.moveTo(cx, 0)
  ctx.lineTo(cx, h)
  ctx.moveTo(0, cy)
  ctx.lineTo(w, cy)
  for (let i = 1; i < cols * 5; i++) {
    const x = Math.floor((dx * i) / 5) + 0.5
    ctx.moveTo(x, cy - 2)
    ctx.lineTo(x, cy + 2)
  }
  if (dy > 14) {
    for (let i = 1; i < rows * 5; i++) {
      const y = Math.floor((dy * i) / 5) + 0.5
      ctx.moveTo(cx - 2, y)
      ctx.lineTo(cx + 2, y)
    }
  }
  ctx.stroke()
  ctx.restore()
}

// Sweep and XY integrate the same recent history on every redraw. Exposure is
// stable on a paused bench, after a resize and when worker batches skip frames.
export const FAST_MS = 150
export const AUTO_MS = 250

export function trailStart(head: number, n: number, persistence: number) {
  return Math.max(0, Math.floor(head - n * persistence * 5))
}

/** A delayed worker can deliver a batch longer than the ring. Keep a complete
 * trail behind the spot even if we have to skip some of the animation. */
export function pendingSamples(samples: number, n: number, persistence: number, pending: number) {
  const history = Math.max(n, Math.ceil(5 * n * persistence)) + 1
  return Math.max(0, Math.min(pending, samples - 1, CAPACITY - history))
}

export function columnAt(x: number, w: number, n: number, zoom: number) {
  const column = Math.floor(((x / w - 0.5) / zoom + 0.5) * n + 1e-9)
  return column >= 0 && column < n ? column : -1
}

function magnify(scale: ReturnType<typeof verticalScale>, gain: number) {
  if (gain === 1) return scale
  const mid = (scale.hi + scale.lo) / 2
  const half = (scale.hi - scale.lo) / (2 * gain)
  return { lo: mid - half, hi: mid + half, vdiv: scale.vdiv / gain }
}

function range(src: TraceStore, id: string, start: number, end: number) {
  let min = Infinity
  let max = -Infinity
  for (let i = start; i < end; i++) {
    const s = src.at(id, i)
    if (!s) continue
    min = Math.min(min, s[0])
    max = Math.max(max, s[1])
  }
  return { min, max }
}

function channelInk(hex: string, palette: Palette) {
  const colour = "#" + inkColour(hex, palette.paper).toString(16).padStart(6, "0")
  return `color-mix(in srgb, ${colour} 80%, ${palette.fg})`
}

function drawXY(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  beam: Phosphor,
  src: TraceStore,
  ids: ScopeChannel[],
  n: number,
  head: number,
  settings: BeamSettings,
  colours: Palette,
  position: number,
) {
  const side = Math.min(w, h)
  const left = (w - side) / 2
  const above = (h - side) / 2
  if (settings.grid) {
    ctx.save()
    ctx.translate(left, above)
    graticule(ctx, side, side, 8, 8, side / 2, colours)
    ctx.restore()
  }
  if (ids.length < 2) return
  const [xc, yc] = ids
  const from = trailStart(head, n, settings.persistence)
  const division = (id: string) => {
    const { min, max } = range(src, id, Math.min(from, Math.max(0, Math.floor(head) + 1 - n)), Math.ceil(head) + 1)
    if (min > max) return 1
    return niceStep((Math.max(Math.abs(min), Math.abs(max)) || 1) / 3.5)
  }
  const gain = settings.zoom * 2 ** settings.gain
  const xdiv = (xc.display?.volts ?? division(xc.id)) / gain
  const ydiv = (yc.display?.volts ?? division(yc.id)) / gain
  const kx = side / (8 * xdiv)
  const ky = side / (8 * ydiv)
  drawTrail(
    beam,
    from,
    head,
    n,
    (3 * side * gain) / n,
    settings.persistence,
    false,
    (i) => {
      const sx = src.sample(xc.id, i)
      const sy = src.sample(yc.id, i)
      if (sx === null || sy === null) return null
      return { x: w / 2 + sx * kx + ((xc.display?.offset ?? 0) * side) / 8, y: h / 2 - sy * ky - ((yc.display?.offset ?? 0) * side) / 8 }
    },
    settings.factor,
    settings.history,
  )
  beam.expose(ctx, beamColour(settings, yc.color, false, position))
  beam.finish(ctx)
  label(ctx, `Y ${yc.label}  ${formatSI(ydiv, "V", gain === 1 ? 0 : 2)}/div`, 8, 15, "left", channelInk(yc.color, colours), colours.bg)
  label(ctx, `X ${xc.label}  ${formatSI(xdiv, "V", gain === 1 ? 0 : 2)}/div`, w - 8, h - 8, "right", channelInk(xc.color, colours), colours.bg)
}

export function paintScope(ctx: CanvasRenderingContext2D, w: number, h: number, beam: Phosphor, src: TraceStore, screen: Screen) {
  const { channels, win, mode, split, trigId, settings, frozen, hover, cursor, shot } = screen
  const n = screenSamples(src, win)
  const len = src.length
  const fast = mode === "sweep" && (screen.sweepMs ?? Infinity) < FAST_MS
  const sweep = mode === "sweep" && !fast
  const moving = sweep || mode === "xy"
  const head = len - 1 - (moving ? screen.hidden : 0)
  const colours = screenPalette(settings, screen.theme ?? palette(BACKGROUNDS.paper, true))
  const { bg, fg, paper } = colours
  const available = channels.filter((c) => src.has(c.id))
  const ids = mode === "xy" ? available : available.filter((c) => !c.display?.hidden)
  const position = src.bucket > 0 ? Math.max(0, (Math.round(src.end / src.bucket) - len + head) / n) : 0
  const labelColour = (hex: string) => channelInk(hex, colours)
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)
  ctx.font = "11px ui-monospace, monospace"
  if (ids.length >= (mode === "xy" ? 2 : 1))
    beam.begin(
      w,
      h,
      ctx.getTransform().a,
      mode !== "xy" && channels.length > 1 && settings.amberShift ? { ...settings, amberShift: 0 } : settings,
      position,
      frozen || screen.idle,
      moving,
      paper,
      mode === "xy" ? 1 : ids.length,
    )
  beam.uniform = mode !== "xy"
  if (mode === "xy") {
    drawXY(ctx, w, h, beam, src, ids, n, head, settings, colours, position)
    if (frozen) label(ctx, "HOLD", w / 2, 15, "center", fg, bg)
    return
  }

  const pre = preTrigger(n, screen.trigger)
  const first = src.bucket > 0 ? Math.round(src.end / src.bucket) - len : 0
  const column = (i: number) => (((first + i) % n) + n) % n
  const beamCol = column(Math.floor(head))
  const trigger = channels.find((c) => c.id === trigId)
  const trigColor = trigger ? labelColour(trigger.color) : fg
  let start = Math.max(0, len - n)
  let trigCol = -1
  if (!sweep && trigId !== null && src.has(trigId) && len >= n) {
    let edge = mode === "single" ? (frozen ? shot : -1) : triggerEdge(src, trigId, Math.max(0, len - 2 * n), len, n - pre, false, screen.trigger)
    const auto = mode === "single" ? undefined : screen.auto
    if (auto) {
      const now = performance.now()
      if (edge >= 0) {
        auto.edge = first + edge
        auto.at = now
      } else if (now - auto.at < AUTO_MS && auto.edge - first >= pre && auto.edge - first < len) edge = auto.edge - first
    }
    if (edge >= 0) {
      start = Math.max(0, edge - pre)
      if (!fast) trigCol = edge - start
    }
  }
  // A cursor always measures the newest pass through a column, even with a long afterglow.
  const age = (col: number) => (beamCol - col + n) % n
  const bucketAt = (col: number) => (sweep ? Math.floor(head) - age(col) : start + col)
  const px = (w * settings.zoom) / n
  const xOf = (col: number) => col * px + (w * (1 - settings.zoom)) / 2
  const gain = settings.zoom * 2 ** settings.gain
  const from = sweep ? trailStart(head, n, settings.persistence) : start
  const end = sweep ? Math.ceil(head) + 1 : Math.min(start + n, len)
  // Include the complete visible trail and a few screens to stabilise autoranging.
  const ranges = ids.map((c) => range(src, c.id, Math.max(0, Math.min(from, end - 4 * n)), end))
  // A single graticule must represent the same number of divisions for
  // every channel, even when manual scales and auto-ranging are mixed.
  const separate = split || ids.some((c) => c.display?.volts || c.display?.offset)
  const automatic = ranges.filter((_, i) => !ids[i].display?.volts)
  const shared = magnify(verticalScale(Math.min(...automatic.map((r) => r.min)), Math.max(...automatic.map((r) => r.max)), separate), gain)
  const scales = new Map(
    ids.map((c, i) => {
      const volts = c.display?.volts
      const auto = split ? magnify(verticalScale(ranges[i].min, ranges[i].max, true), gain) : shared
      const base = volts ? magnify({ lo: -4 * volts, hi: 4 * volts, vdiv: volts }, gain) : auto
      const offset = (c.display?.offset ?? 0) * base.vdiv
      return [c.id, { lo: base.lo - offset, hi: base.hi - offset, vdiv: base.vdiv }]
    }),
  )
  const yOf = (c: ScopeChannel) => {
    const { lo, hi } = scales.get(c.id) ?? shared
    return (v: number) => h - ((v - lo) / (hi - lo)) * h
  }
  if (settings.grid) {
    const { hi, lo, vdiv } = scales.get(trigId ?? "") ?? scales.values().next().value ?? shared
    graticule(ctx, w, h, DIVISIONS, Math.round((hi - lo) / vdiv), (hi * h) / (hi - lo), colours)
  }

  for (const c of ids) {
    const y = yOf(c)
    const colour = c.display?.colour ?? beamColour(settings, c.color, channels.length > 1, position)
    drawTrail(
      beam,
      from,
      sweep ? head : end - 1,
      n,
      px,
      sweep ? settings.persistence : 0,
      sweep,
      (i, light) => {
        const s = src.at(c.id, i)
        if (!s) return null
        const x = xOf(sweep ? column(i) : i - start)
        // An ordinary slope already traverses the bucket's voltage interval.
        // Lighting a bar there as well puts a bright dot at every sample. Add
        // only excursions outside the neighbouring midpoints (including spikes).
        const high = y(s[1])
        const low = y(s[0])
        const centre = (low + high) / 2
        if (low - high > 1 && i <= head && (!sweep || settings.history === 1 || i > head - settings.history * n)) {
          const before = i > from && (!sweep || column(i) !== 0) ? src.at(c.id, i - 1) : null
          const after = i < Math.floor(head) && i + 1 < end && (!sweep || column(i + 1) !== 0) ? src.at(c.id, i + 1) : null
          const a = before ? y((before[0] + before[1]) / 2) : centre
          const b = after ? y((after[0] + after[1]) / 2) : centre
          const up = high < Math.min(a, b)
          const down = low > Math.max(a, b)
          if (up && !down) return { x, y: high }
          if (down && !up) return { x, y: low }
          if (up) beam.line(x, centre, x, high, px / 2, light, sweep ? (head - i) / n : 0)
          if (down) beam.line(x, centre, x, low, px / 2, light, sweep ? (head - i) / n : 0)
        }
        return { x, y: centre }
      },
      settings.factor,
      sweep ? settings.history : 1,
    )
    beam.expose(ctx, colour, c.display?.intensity)
  }
  if (ids.length) beam.finish(ctx)
  // Trigger point: a marker at the top of the column the edge was found in.
  if (trigCol >= 0) {
    const x = xOf(trigCol)
    ctx.save()
    ctx.fillStyle = trigColor
    ctx.beginPath()
    ctx.moveTo(x - 4, 0)
    ctx.lineTo(x + 4, 0)
    ctx.lineTo(x, 6)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }

  // Cursors: the hovered column, and the planted one to measure against. Time reads from
  // the trigger point on a triggered screen, back from the beam on a sweep.
  const timeAt = (col: number) => (sweep ? -age(col) : col - Math.max(trigCol, 0)) * src.bucket
  const hv = hover
  const hoverCol = hv && src.bucket > 0 ? columnAt(hv.x, w, n, settings.zoom) : -1
  const drawCursor = (col: number, strong: boolean) => {
    const x = Math.round(xOf(col)) + 0.5
    ctx.save()
    ctx.strokeStyle = fg
    ctx.globalAlpha = strong ? 0.6 : 0.35
    ctx.setLineDash(strong ? [] : [3, 3])
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, h)
    ctx.stroke()
    ctx.restore()
    for (const c of ids) {
      const i = bucketAt(col)
      const s = i < 0 ? null : src.at(c.id, i)
      if (!s) continue
      ctx.save()
      ctx.fillStyle = labelColour(c.color)
      ctx.beginPath()
      ctx.arc(xOf(col), yOf(c)((s[0] + s[1]) / 2), 3, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
  }
  const planted = cursor
  if (planted !== null && planted < n) drawCursor(planted, true)
  if (hoverCol >= 0) drawCursor(hoverCol, false)
  const readout: { text: string; color: string }[] = []
  const mid = (c: ScopeChannel, col: number) => {
    const i = bucketAt(col)
    const s = i < 0 ? null : src.at(c.id, i)
    return s ? (s[0] + s[1]) / 2 : null
  }
  if (hoverCol >= 0) {
    const tRef = trigCol >= 0 || sweep ? "" : " from left"
    readout.push({ text: `t ${formatSI(timeAt(hoverCol), "s")}${tRef}`, color: fg })
    for (const c of ids) {
      const i = bucketAt(hoverCol)
      const s = i < 0 ? null : src.at(c.id, i)
      if (!s) continue
      // A bucket that swings more than a hairline is read out as its extremes too.
      const { lo, hi } = scales.get(c.id) ?? shared
      const span = s[1] - s[0] > (hi - lo) / 100 ? `  (${formatSI(s[0], "V")} … ${formatSI(s[1], "V")})` : ""
      readout.push({ text: `${c.label}  ${formatSI((s[0] + s[1]) / 2, "V")}${span}`, color: labelColour(c.color) })
    }
    if (planted !== null && planted < n && planted !== hoverCol) {
      const dt = Math.abs(timeAt(hoverCol) - timeAt(planted))
      readout.push({ text: `Δt ${formatSI(dt, "s")}  ${dt > 0 ? formatSI(1 / dt, "Hz") : ""}`, color: fg })
      for (const c of ids) {
        const a = mid(c, planted)
        const v = mid(c, hoverCol)
        if (a !== null && v !== null) readout.push({ text: `ΔV ${c.label}  ${formatSI(v - a, "V")}`, color: labelColour(c.color) })
      }
    }
  }
  // The readout box sits away from the hover, so it never hides what is under the cursor.
  if (readout.length) {
    const left = hv && hv.x < w / 2
    const x0 = left ? w - 8 : 8
    readout.forEach((r, k) => label(ctx, r.text, x0, 30 + k * 13, left ? "right" : "left", r.color, bg))
  }

  // Scale legend: the extremes down the left on a shared scale, volts per division top
  // right — one line per channel in its colour when each has its own.
  if (separate) {
    ids.forEach((c, k) =>
      label(ctx, `${c.label} ${formatSI(scales.get(c.id)!.vdiv, "V", gain === 1 ? 0 : 2)}/div`, w - 8, 15 + k * 13, "right", labelColour(c.color), bg),
    )
  } else {
    label(ctx, formatSI(shared.hi, "V", 1), 8, 15, "left", fg, bg)
    label(ctx, formatSI(shared.lo, "V", 1), 8, h - 8, "left", fg, bg)
    label(ctx, `${formatSI(shared.vdiv, "V", gain === 1 ? 0 : 2)}/div`, w - 8, 15, "right", fg, bg)
  }
  if (frozen) label(ctx, mode === "single" && shot >= 0 ? "SINGLE — captured" : "HOLD", w / 2, 15, "center", fg, bg)
  else if (mode === "single") label(ctx, "SINGLE — armed", w / 2, 15, "center", fg, bg)
}
