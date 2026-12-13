import * as React from "react"
import { CrosshairIcon, PauseIcon, PinIcon, PlayIcon, TableIcon, XIcon } from "lucide-react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { OverflowRow } from "@/components/ui/overflow-row"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatSI } from "@/sim/units"
import { levelAt } from "@/sim/protocols"
import { Splitter } from "@/components/ui/splitter"
import { usePanelSize } from "@/hooks/use-panel-size"
import type { ScopeChannel } from "@/components/scope/Scope"
import { assignRoles, LOGIC_SPANS, type DecoderConfig, type Protocol } from "./decoder-config"
import { glide, onWheel, panBy, pinch, stepSpan, zoomTo, type View } from "./view-gesture"
import type { LogicStore } from "./logic-store"
import { useElementSize } from "@/hooks/use-element-size"
import { type ChannelFrame, type Packet } from "./frame-log"
import { triggerText, type LogicSession, type TriggerKind } from "./logic-session"
import { FrameTable } from "./FrameTable"

/** The table's height in this browser, and whether it is shown. */
const TABLE_KEY = "emul.logic.table"
const TABLE_OPEN_KEY = "emul.logic.tableOpen"
const readOpen = () => {
  try {
    return localStorage.getItem(TABLE_OPEN_KEY) !== "false"
  } catch {
    return true
  }
}

const ROW = 34
const TIME_PREFIXES: readonly (readonly [number, string])[] = [[1, ""], [1e-3, "m"], [1e-6, "µ"], [1e-9, "n"]]
const LABEL_W = 0
/** A board's mark across the waveform (a reset, an outage, a new image): amber, the colour of a note, not of a fault. */
const MARK_COLOR = "#f59e0b"
const BAUDS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600, 1000000]

const PROTOCOLS: { value: Protocol; label: string }[] = [
  { value: "none", label: "No decoder" },
  { value: "uart", label: "UART" },
  { value: "spi", label: "SPI" },
  { value: "i2c", label: "I²C" },
  { value: "onewire", label: "1-Wire" },
]
const SPAN_ITEMS = LOGIC_SPANS.map((t) => ({ value: String(t), label: formatSI(t, "s", 0) }))
/** A span between the steps, two decimals at most, no trailing zeros: 3.7 ms, 1.28 ms, 250 µs. */
const spanLabel = (span: number) => formatSI(span, "s", 2).replace(/(\.\d*?)0+ /, "$1 ").replace(/\. /, " ")
/** The span steps, and the span the hands left the view at when it is none of them (pinched to 3.7 ms). */
const spanItems = (span: number) =>
  SPAN_ITEMS.some((i) => Number(i.value) === span) ? SPAN_ITEMS : [...SPAN_ITEMS, { value: String(span), label: spanLabel(span) }].sort((a, b) => Number(a.value) - Number(b.value))
const BAUD_ITEMS = BAUDS.map((b) => ({ value: String(b), label: `${b} Bd` }))
const FRAMES = ["8N1", "8E1", "8O1", "8N2", "7E1", "7O1", "7N1", "8N1.5", "9N1"]
const FRAME_ITEMS = [...FRAMES.map((f) => ({ value: f, label: f })), ...FRAMES.map((f) => ({ value: `${f}/inv`, label: `${f} inv` }))]
const WORDS = [8, 16, 12, 9, 4]
const WORD_ITEMS = WORDS.flatMap((b) => [
  { value: `${b}m`, label: `${b}-bit MSB` },
  { value: `${b}l`, label: `${b}-bit LSB` },
])
const CS_ITEMS = [
  { value: "low", label: "CS̅ low" },
  { value: "high", label: "CS high" },
]
const MODE_ITEMS = ["00", "01", "10", "11"].map((m) => ({ value: m, label: `Mode ${Number(m[0]) * 2 + Number(m[1])}` }))

const ROLES: Record<Protocol, { key: string; label: string; optional?: boolean }[]> = {
  none: [],
  uart: [
    { key: "rx", label: "RX", optional: true },
    { key: "tx", label: "TX", optional: true },
  ],
  spi: [
    { key: "sck", label: "SCK" },
    { key: "mosi", label: "MOSI", optional: true },
    { key: "miso", label: "MISO", optional: true },
    { key: "cs", label: "CS", optional: true },
  ],
  i2c: [
    { key: "sda", label: "SDA" },
    { key: "scl", label: "SCL" },
  ],
  onewire: [{ key: "dq", label: "DQ" }],
}

type Props = React.ComponentProps<"div"> & {
  store: LogicStore
  /** The decoded rows, the device layer, the search and the trigger: kept while the tab is closed. */
  session: LogicSession
  version: number
  channels: ScopeChannel[]
  span: number
  onSpanChange: (seconds: number) => void
  decoder: DecoderConfig
  onDecoderChange: (d: DecoderConfig) => void
  canHold: boolean
  onHold: () => void
  onRelease: (id: string) => void
  /** The watched buses' decoded frames in a window, drawn over their own channels (the Bus tab decodes them). */
  busFrames?: (from: number, to: number) => readonly (ChannelFrame & { key: string })[]
  /** A bus's bubble clicked: its row in the Bus tab. */
  onBusFramePick?: (key: string) => void
  /** Decoder settings the watched buses offer: "From bus › I2C1" copies one, on purpose. */
  busDecoders?: readonly { name: string; decoder: DecoderConfig }[]
}

/** The packets' frames that reach into [from, to], each with its packet's id. Packets are in time order. */
function framesIn(packets: readonly Packet[], from: number, to: number): (ChannelFrame & { packet: number })[] {
  const out: (ChannelFrame & { packet: number })[] = []
  // Walk back from the newest: a packet that ends a whole window before `from` is the last one to look at.
  for (let i = packets.length - 1; i >= 0; i--) {
    const p = packets[i]
    if (p.end < from - (to - from)) break
    if (p.start > to || p.end < from) continue
    for (const f of p.frames) if (f.frame.end >= from && f.frame.start <= to) out.push({ ...f, packet: p.id })
  }
  return out
}

/**
 * Logic analyser: every probe is a channel drawn as a digital waveform from the exact-time
 * edges the simulation recorded, over a window that follows the newest sample (or holds
 * still), with a UART/SPI/I²C decoder writing the bytes over the signals. Wheel to zoom,
 * drag to pan while held.
 */
export function LogicAnalyser({ className, store, session, version, channels, span, onSpanChange, decoder, onDecoderChange, canHold, onHold, onRelease, busFrames, onBusFramePick, busDecoders = [], ...props }: Props) {
  const canvas = React.useRef<HTMLCanvasElement>(null)
  // The dock sets its size; a resize redraws even while nothing new arrives (a paused bench).
  const size = useElementSize(canvas)
  const [held, setHeld] = React.useState(false)
  /** Right edge of the window while held, in simulated seconds. */
  const [holdEnd, setHoldEnd] = React.useState(0)
  const drag = React.useRef<{ x: number; end: number } | null>(null)
  const root = React.useRef<HTMLDivElement>(null)

  // Every frame of the capture, grouped into the table's packets; kept up to date chunk by chunk by
  // the bench (with this tab closed too). A sync is idempotent (the same capture end decodes nothing
  // new), so it also runs as the render derives from it: a new decoder setting shows at once.
  const log = session.log
  // Session changes (the device picked, the search, the trigger) are not React state: a bump re-renders.
  const [, bump] = React.useReducer((n: number) => n + 1, 0)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` stands for the store's contents
  const logVersion = React.useMemo(() => (session.sync(store, decoder), log.version), [session, log, store, version, decoder])
  const protocol = decoder.protocol === "none" ? null : decoder.protocol
  const stack = protocol ? session.stackFor(protocol) : "off"
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `logVersion` stands for the rows
  const meaningOf = React.useMemo(() => (protocol ? session.meaningOf(protocol) : undefined), [session, protocol, stack, logVersion])
  const packets = log.packets
  const [selected, setSelected] = React.useState<number | null>(null)
  const [hovered, setHovered] = React.useState<number | null>(null)
  /** Frame boxes as last drawn, for the pointer to find the packet under it (or a bus's row). */
  const boxes = React.useRef<{ x0: number; x1: number; y0: number; y1: number; packet: number; busKey?: string }[]>([])
  /** The Bus row shown here: its frames are lit on the waveform. */
  const [busKey, setBusKey] = React.useState<string | null>(null)

  const [tableOpen, setTableOpen] = React.useState(readOpen)
  const toggleTable = () => {
    setTableOpen(!tableOpen)
    try {
      localStorage.setItem(TABLE_OPEN_KEY, String(!tableOpen))
    } catch {
      // Private mode: the choice lasts the session.
    }
  }
  // The waveform keeps room for every channel (and the toolbar): the table takes what is left, at most.
  const waveRoom = 32 + 12 + Math.max(1, channels.length) * ROW
  const table = usePanelSize({ key: TABLE_KEY, initial: 150, min: 72, max: () => Math.max(72, (root.current?.clientHeight ?? 400) - waveRoom) })
  const rootSize = useElementSize(root)
  // A dock made shorter than it was squeezes the table first, never the channels.
  const tableHeight = rootSize.height ? Math.max(72, Math.min(table.size, rootSize.height - waveRoom)) : table.size

  const followEnd = () => (store.lastEdge > 0 && store.end - store.lastEdge > span * 0.2 ? store.lastEdge + span * 0.2 : store.end)
  const toggleHold = () => {
    if (!held) setHoldEnd(followEnd())
    setHeld(!held)
  }

  // Redraw on every store change and on settings changes.
  React.useEffect(() => {
    const el = canvas.current
    if (!el) return
    const ctx = el.getContext("2d")
    if (!ctx) return
    const dpr = window.devicePixelRatio || 1
    const w = el.clientWidth
    const h = el.clientHeight
    if (el.width !== w * dpr || el.height !== h * dpr) {
      el.width = w * dpr
      el.height = h * dpr
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const fg = getComputedStyle(el).color
    // Following, the window ends a little after the newest edge, not at "now": a bursty bus
    // (an SPI transfer every 10 ms) would otherwise sit in the empty gap off the left edge.
    const end = held ? holdEnd : store.lastEdge > 0 && store.end - store.lastEdge > span * 0.2 ? store.lastEdge + span * 0.2 : store.end
    const from = end - span
    const x = (t: number) => LABEL_W + ((t - from) / span) * (w - LABEL_W)

    // Time grid: ten divisions, labelled with the time before the right edge.
    ctx.save()
    ctx.strokeStyle = fg
    ctx.fillStyle = fg
    ctx.font = "10px ui-monospace, monospace"
    ctx.textAlign = "left"
    const [scale, prefix] = TIME_PREFIXES.find(([k]) => span * 0.9 >= k) ?? TIME_PREFIXES[TIME_PREFIXES.length - 1]
    const decimals = Math.min(3, Math.max(0, Math.ceil(-Math.log10(span / 10 / scale) - 1e-9)))
    const tick = (i: number) => `−${((span * (1 - i / 10)) / scale).toFixed(decimals)} ${prefix}s`
    const widest = Math.max(...Array.from({ length: 9 }, (_, k) => ctx.measureText(tick(k + 1)).width))
    const division = (w - LABEL_W) / 10
    const every = [1, 2, 5, 10].find((k) => k * division >= widest + 8) ?? 10
    for (let i = 0; i <= 10; i++) {
      const xx = Math.round(LABEL_W + (i / 10) * (w - LABEL_W)) + 0.5
      ctx.globalAlpha = 0.12
      ctx.beginPath()
      ctx.moveTo(xx, 0)
      ctx.lineTo(xx, h)
      ctx.stroke()
      if (i > 0 && i < 10 && i % every === 0 && xx + 3 + ctx.measureText(tick(i)).width <= w) {
        ctx.globalAlpha = 0.5
        ctx.fillText(tick(i), xx + 3, h - 3)
      }
    }
    ctx.restore()

    const ids = channels.filter((c) => store.has(c.id))
    const own = decoder.protocol === "none" ? [] : framesIn(packets, from, end)
    // A bus's frames go over its channels, unless the analyser's own decoder already reads that channel.
    const decoded = new Set(decoder.protocol === "none" ? [] : Object.values(decoder.roles))
    const bus = (busFrames?.(from, end) ?? []).filter((f) => !decoded.has(f.channel)).map((f) => ({ ...f, packet: -1, busKey: f.key }))
    const frames: (ChannelFrame & { packet: number; busKey?: string })[] = bus.length ? [...own, ...bus] : own
    const lit = new Set([selected, hovered])
    boxes.current = []
    ids.forEach((c, row) => {
      const s = store.edges(c.id)
      if (!s) return
      const top = 6 + row * ROW
      const yHigh = top + 6
      const yLow = top + ROW - 10
      ctx.save()
      ctx.strokeStyle = c.color
      ctx.lineWidth = 1.5
      ctx.lineJoin = "miter"
      ctx.beginPath()
      // Start at the level in force at the left edge, then every edge inside the window.
      let level = levelAt(s, from)
      let px = x(from)
      ctx.moveTo(px, level ? yHigh : yLow)
      let i = 0
      // Binary search to the first edge after `from`.
      let lo = 0
      let hi = s.count
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (s.times[mid] <= from) lo = mid + 1
        else hi = mid
      }
      i = lo
      // Edges denser than a pixel collapse into a filled block.
      let lastPx = -Infinity
      for (; i < s.count && s.times[i] <= end; i++) {
        const t = s.times[i]
        const nx = x(t)
        const nl = s.levels[i] === 1
        if (nx - lastPx < 0.8 && nx - px < 0.8) {
          level = nl
          continue
        }
        ctx.lineTo(nx, level ? yHigh : yLow)
        ctx.lineTo(nx, nl ? yHigh : yLow)
        level = nl
        lastPx = px
        px = nx
      }
      ctx.lineTo(x(end), level ? yHigh : yLow)
      ctx.stroke()
      // Channel label and the level at the right edge.
      ctx.font = "10px ui-monospace, monospace"
      ctx.textAlign = "left"
      ctx.globalAlpha = 0.85
      ctx.fillStyle = c.color
      ctx.fillText(c.label, LABEL_W + 4, top + 4 + 8)
      ctx.restore()

      // Decoded frames over this channel.
      for (const f of frames) {
        if (f.channel !== c.id) continue
        const a = x(f.frame.start)
        const b = x(f.frame.end)
        const mid = (yHigh + yLow) / 2
        boxes.current.push({ x0: Math.min(a, b - 3) - 2, x1: Math.max(b, a + 3) + 2, y0: top, y1: top + ROW, packet: f.packet, busKey: f.busKey })
        ctx.save()
        // The row lit in the table (hovered or selected), or the Bus row shown here: its frames stand out.
        if (f.busKey ? f.busKey === busKey : lit.has(f.packet)) {
          ctx.globalAlpha = 0.22
          ctx.fillStyle = fg
          ctx.fillRect(Math.min(a, b - 3) - 2, top, Math.max(b - a, 3) + 4, ROW - 2)
        }
        const color = f.frame.kind === "error" ? "#ef4444" : f.frame.kind === "control" ? "#a855f7" : c.color
        ctx.fillStyle = color
        ctx.strokeStyle = color
        if (b - a < 3) {
          // A point event (START/STOP): a marker with the text above.
          ctx.globalAlpha = 0.9
          ctx.beginPath()
          ctx.moveTo(a, yHigh - 2)
          ctx.lineTo(a, yLow + 2)
          ctx.stroke()
          ctx.font = "bold 10px ui-monospace, monospace"
          ctx.textAlign = "center"
          ctx.fillText(f.frame.text, a, top + 5)
        } else {
          ctx.globalAlpha = 0.18
          ctx.fillRect(a, yHigh - 3, b - a, yLow - yHigh + 6)
          ctx.globalAlpha = 0.9
          ctx.lineWidth = 1
          ctx.strokeRect(Math.round(a) + 0.5, yHigh - 3 + 0.5, Math.round(b - a), yLow - yHigh + 6)
          ctx.font = "10px ui-monospace, monospace"
          ctx.textAlign = "center"
          ctx.fillStyle = fg
          const text = ctx.measureText(f.frame.text).width < b - a - 4 ? f.frame.text : ctx.measureText(f.frame.text.split(" ")[0]).width < b - a - 4 ? f.frame.text.split(" ")[0] : ""
          if (text) ctx.fillText(text, (a + b) / 2, mid + 3.5)
        }
        ctx.restore()
      }
    })
    // What happened to the boards (a reset, an outage, a new image): a line across every channel, its words at the top.
    const marks = store.marksIn(from, end)
    if (marks.length) {
      ctx.save()
      ctx.font = "10px ui-sans-serif, system-ui, sans-serif"
      ctx.textAlign = "left"
      let freeFrom = -Infinity
      for (const m of marks) {
        const xx = Math.round(x(m.t)) + 0.5
        ctx.strokeStyle = MARK_COLOR
        ctx.globalAlpha = 0.8
        ctx.setLineDash([3, 3])
        ctx.beginPath()
        ctx.moveTo(xx, 0)
        ctx.lineTo(xx, h - 14)
        ctx.stroke()
        // Marks closer than their words: the later one keeps its line, the words go to the first.
        if (xx < freeFrom) continue
        const label = m.text
        const tw = ctx.measureText(label).width
        const lx = Math.min(xx + 3, w - tw - 4)
        // A pill of its own: the words stay legible over a busy channel's frames, in either theme.
        ctx.setLineDash([])
        ctx.globalAlpha = 0.92
        ctx.fillStyle = MARK_COLOR
        ctx.beginPath()
        ctx.roundRect(lx - 2, 1, tw + 4, 12, 3)
        ctx.fill()
        ctx.globalAlpha = 1
        ctx.fillStyle = "#1c1917"
        ctx.fillText(label, lx, 10)
        freeFrom = lx + tw + 6
      }
      ctx.restore()
    }
    if (store.dropped) {
      ctx.save()
      ctx.fillStyle = "#ef4444"
      ctx.font = "10px ui-monospace, monospace"
      ctx.textAlign = "right"
      ctx.fillText("edges dropped: the bus is faster than the analyser keeps up with", w - 4, 11)
      ctx.restore()
    }
  }, [store, version, channels, span, decoder, held, holdEnd, size, packets, logVersion, selected, hovered, busFrames, busKey])

  // The hands on the waveform (view-gesture.ts): a wheel or swipe up and down zooms about the pointer, a
  // trackpad pinches and swipes, a phone drags with inertia and pinches with two fingers. Panning
  // holds the screen; zooming while following keeps following. Several events can land before React
  // re-renders: the view they step from is tracked here. The wheel is attached by hand, non-passive:
  // the page must neither scroll nor zoom (a pinch is ctrl+wheel) under the analyser.
  const spanNow = React.useRef(span)
  const endNow = React.useRef(holdEnd)
  React.useEffect(() => {
    spanNow.current = span
  }, [span])
  React.useEffect(() => {
    endNow.current = holdEnd
  }, [holdEnd])
  const plotWidth = () => Math.max(1, (canvas.current?.clientWidth ?? 1) - LABEL_W)
  const fracAt = (clientX: number) => {
    const el = canvas.current
    if (!el) return 1
    return Math.min(1, Math.max(0, (clientX - el.getBoundingClientRect().left - LABEL_W) / plotWidth()))
  }
  const viewNow = (): View => ({ span: spanNow.current, end: heldRef.current ? endNow.current : followEnd() })
  const heldRef = React.useRef(held)
  React.useEffect(() => {
    heldRef.current = held
  }, [held])
  /**
   * Show a view: a pan (or a zoom while held) holds the screen at its end, kept on the capture: not
   * past the newest sample, not before the oldest (a flick stops there instead of gliding into
   * nothing). Returns whether the end had to be stopped.
   */
  const apply = (v: View, panned: boolean): boolean => {
    if (v.span !== spanNow.current) {
      spanNow.current = v.span
      onSpanChange(v.span)
    }
    if (!panned && !heldRef.current) return false
    const lo = Math.min(store.end, store.start + v.span)
    const end = Math.min(store.end, Math.max(lo, v.end))
    endNow.current = end
    heldRef.current = true
    setHoldEnd(end)
    setHeld(true)
    return end !== v.end
  }
  const applyRef = React.useRef(apply)
  React.useEffect(() => {
    applyRef.current = apply
  })
  const wheel = (e: WheelEvent) => {
    e.preventDefault()
    const { view, panned } = onWheel(viewNow(), e, fracAt(e.clientX), plotWidth())
    applyRef.current(view, panned)
  }
  const wheelRef = React.useRef(wheel)
  React.useEffect(() => {
    wheelRef.current = wheel
  })
  React.useEffect(() => {
    const el = canvas.current
    if (!el) return
    const onWheelEvent = (e: WheelEvent) => wheelRef.current(e)
    el.addEventListener("wheel", onWheelEvent, { passive: false })
    return () => el.removeEventListener("wheel", onWheelEvent)
  }, [])

  /** Pointers down on the plot (fingers, the mouse), and the view when the second finger landed. */
  const pointers = React.useRef(new Map<number, number>())
  const pinchFrom = React.useRef<{ view: View; a: number; b: number } | null>(null)
  /** The finger's last moves, for a flick's speed; the glide's frame. */
  const trail = React.useRef<{ t: number; x: number }[]>([])
  const coast = React.useRef<number | null>(null)
  const stopCoast = () => {
    if (coast.current !== null) cancelAnimationFrame(coast.current)
    coast.current = null
  }
  React.useEffect(() => stopCoast, [])
  const lastTap = React.useRef<{ t: number; x: number } | null>(null)
  const xOf = (clientX: number) => clientX - (canvas.current?.getBoundingClientRect().left ?? 0) - LABEL_W

  const onPointerDown = (e: React.PointerEvent) => {
    stopCoast()
    pointers.current.set(e.pointerId, e.clientX)
    try {
      ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    } catch {
      // A pointer the browser no longer tracks (lifted already, or synthetic): no capture, the gesture goes on.
    }
    if (pointers.current.size === 2) {
      // A second finger: from now on a pinch, about the view as it was.
      const [a, b] = [...pointers.current.values()]
      pinchFrom.current = { view: viewNow(), a: xOf(a), b: xOf(b) }
      drag.current = null
      down.current = null
      return
    }
    const end = viewNow().end
    drag.current = { x: e.clientX, end }
    down.current = { x: e.clientX, y: e.clientY }
    trail.current = [{ t: e.timeStamp, x: e.clientX }]
  }
  const down = React.useRef<{ x: number; y: number } | null>(null)
  const onPointerMove = (e: React.PointerEvent) => {
    const el = canvas.current
    if (!el) return
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, e.clientX)
    const p = pinchFrom.current
    if (p && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()]
      apply(pinch(p.view, p.a, p.b, xOf(a), xOf(b), plotWidth()), true)
      return
    }
    const d = drag.current
    if (!d) {
      // Over a frame: light its row in the table.
      const r = el.getBoundingClientRect()
      const px = e.clientX - r.left
      const py = e.clientY - r.top
      const box = boxes.current.find((b) => px >= b.x0 && px <= b.x1 && py >= b.y0 && py <= b.y1)
      setHovered(box && box.packet >= 0 ? box.packet : null)
      return
    }
    // A press that has not moved yet is still a click (on a bus's bubble, say): no hold.
    if (down.current && Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) <= 3 && !heldRef.current) return
    trail.current.push({ t: e.timeStamp, x: e.clientX })
    if (trail.current.length > 6) trail.current.shift()
    apply(panBy({ span: spanNow.current, end: d.end }, e.clientX - d.x, plotWidth()), true)
  }
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId)
    if (pinchFrom.current) {
      // One finger of a pinch lifted: the other drags on from where it is.
      if (pointers.current.size < 2) pinchFrom.current = null
      const [left] = [...pointers.current.values()]
      drag.current = left === undefined ? null : { x: left, end: viewNow().end }
      return
    }
    const wasDrag = drag.current
    drag.current = null
    // A flick on a touch screen glides on and slows down, as a list does.
    if (wasDrag && e.pointerType === "touch" && e.type === "pointerup") {
      const t = trail.current
      const first = t[0]
      const last = t[t.length - 1]
      const dt = last && first ? (last.t - first.t) / 1000 : 0
      let speed = dt > 0 && e.timeStamp - last!.t < 80 ? (last!.x - first!.x) / dt : 0
      if (Math.abs(speed) > 200) {
        let prev = performance.now()
        const step = (now: number) => {
          const g = glide(speed, (now - prev) / 1000)
          prev = now
          speed = g.speed
          const stopped = applyRef.current(panBy(viewNow(), g.px, plotWidth()), true)
          coast.current = speed && !stopped ? requestAnimationFrame(step) : null
        }
        coast.current = requestAnimationFrame(step)
      }
    }
    // A click, not a drag, on a bus's bubble: that row in the Bus tab.
    const d = down.current
    down.current = null
    const el = canvas.current
    if (!d || !el || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 3) return
    // A double tap (a finger has no double click): zoom in about it, as maps do.
    if (e.pointerType === "touch") {
      const tap = lastTap.current
      lastTap.current = { t: e.timeStamp, x: e.clientX }
      if (tap && e.timeStamp - tap.t < 300 && Math.abs(e.clientX - tap.x) < 24) {
        lastTap.current = null
        apply(zoomTo(viewNow(), stepSpan(spanNow.current, false), fracAt(e.clientX)), false)
        return
      }
    }
    const r = el.getBoundingClientRect()
    const px = e.clientX - r.left
    const py = e.clientY - r.top
    const box = boxes.current.find((b) => b.busKey && px >= b.x0 && px <= b.x1 && py >= b.y0 && py <= b.y1)
    if (box?.busKey) {
      setBusKey(box.busKey)
      onBusFramePick?.(box.busKey)
    }
  }

  /** A row picked in the table: hold the screen with its packet in the middle, zoomed out enough to show it whole. */
  function selectPacket(p: Packet) {
    setSelected(p.id)
    const length = p.end - p.start
    const fit = length * 1.25 > span ? (LOGIC_SPANS.find((t) => t >= length * 1.25) ?? LOGIC_SPANS[LOGIC_SPANS.length - 1]) : span
    if (fit !== span) onSpanChange(fit)
    setHeld(true)
    setHoldEnd(Math.min(store.end, (p.start + p.end) / 2 + fit / 2))
  }

  // A trigger that fired (here or with the tab closed) brings its row up, once, as it is now (it may have grown since).
  React.useEffect(() => {
    const p = session.takeFocus()
    if (!p) return
    selectPacket(log.packets.find((q) => q.id === p.id) ?? p)
    bump()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selectPacket reads the latest state
  }, [session, log, logVersion])

  // A stretch asked for from elsewhere (a Bus row): the row the analyser decodes there, or just the time.
  // Every render looks: the ask may come while the bench is paused and nothing else changes here.
  // It cannot loop: the span is taken once, and the next render finds none.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    const at = session.takeSpan()
    if (!at) return
    // The analyser's own row only if it is the same transaction (its decoder on the same lines starts
    // it within a sample); never one that merely overlaps in time, which may be another bus's.
    const own = log.packets.find((q) => Math.abs(q.start - at.start) < 1e-7 && Math.abs(q.end - at.end) < 1e-6)
    selectPacket(own ?? { id: -1, start: at.start, end: at.end, protocol: "i2c", type: "", data: [], flags: [], frames: [] })
    if (!own) setSelected(null)
    setBusKey(at.key ?? null)
  })

  const arm = (kind: TriggerKind) => {
    session.arm({ kind, query: kind === "match" ? session.query : "" }, store.end)
    bump()
  }

  // The terminal draws each UART line in the colour of its channel.
  const lineColors = React.useMemo(() => {
    if (decoder.protocol !== "uart") return undefined
    const colour = (role: string) => channels.find((c) => c.id === decoder.roles[role])?.color
    return { rx: colour("rx"), tx: colour("tx") }
  }, [decoder, channels])

  const roles = ROLES[decoder.protocol]
  const setRole = (key: string, id: string) => onDecoderChange({ ...decoder, roles: { ...decoder.roles, [key]: id } })
  // A newly picked protocol takes the channels named for its signals, then the rest in probe order.
  const setProtocol = (p: Protocol) => onDecoderChange({ ...decoder, protocol: p, roles: assignRoles(ROLES[p].map((r) => r.key), channels) })

  return (
    <div ref={root} data-slot="logic-analyser" {...props} className={cn("@container/logic relative flex min-h-0 min-w-0 flex-1 flex-col bg-card text-card-foreground", className)}>
      <OverflowRow leadMin={160} label="More analyser controls">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {channels.map((c) => (
            <span key={c.id} className="flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-1.5 text-[0.6875rem] tabular-nums" style={{ borderColor: c.color }}>
              <span className="size-2 rounded-full" style={{ background: c.color }} />
              <span className="max-w-40 truncate font-mono text-muted-foreground">{c.label}</span>
              {c.live ? (
                <Tooltip>
                  <TooltipTrigger render={<Button variant="ghost" size="icon-xs" className="-mr-1 size-5" disabled={!canHold} onClick={onHold} aria-label="Hold as channel" />}>
                    <PinIcon />
                  </TooltipTrigger>
                  <TooltipContent>{canHold ? "Keep this probe as a channel and free the probe" : "All channels in use"}</TooltipContent>
                </Tooltip>
              ) : c.bus ? (
                <Tooltip>
                  <TooltipTrigger render={<span className="-mr-0.5 rounded bg-muted px-1 font-sans text-[0.625rem] text-muted-foreground" />}>bus</TooltipTrigger>
                  <TooltipContent>A probe of {c.bus}: it stays while the Bus tab watches it</TooltipContent>
                </Tooltip>
              ) : (
                <Button variant="ghost" size="icon-xs" className="-mr-1 size-5" onClick={() => onRelease(c.id)} aria-label="Remove channel">
                  <XIcon />
                </Button>
              )}
            </span>
          ))}
          {channels.length === 0 && <span className="truncate text-[0.6875rem] text-muted-foreground" title="Put the probe (M) on a signal; hold it to add channels.">Put the probe (M) on a signal; hold it to add channels.</span>}
        </div>
        {busDecoders.length > 0 && (
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="outline" size="xs" className="h-6 shrink-0 px-1.5 text-[0.6875rem]" aria-label="Decode as a watched bus" />} />}>From bus</TooltipTrigger>
              <TooltipContent>Decode here as a bus the Bus tab watches: its lines and settings (the Bus tab is not changed)</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="w-48">
              {busDecoders.map((b) => (
                <DropdownMenuItem key={b.name} className="text-xs" onClick={() => onDecoderChange(b.decoder)}>
                  {b.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Select value={decoder.protocol} items={PROTOCOLS} onValueChange={(v) => v !== null && setProtocol(v as Protocol)}>
          <SelectTrigger size="sm" className="h-6 w-auto min-w-20 shrink-0 text-[0.6875rem] whitespace-nowrap" aria-label="Decoder">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {PROTOCOLS.map((p) => (
              <SelectItem key={p.value} value={p.value} className="text-xs">
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {roles.map((role) => (
          <Select key={role.key} value={decoder.roles[role.key] ?? ""} items={[{ value: "", label: "—" }, ...channels.map((c) => ({ value: c.id, label: c.label }))]} onValueChange={(v) => setRole(role.key, v ?? "")}>
            <SelectTrigger size="sm" className="h-6 w-28 text-[0.6875rem]" aria-label={role.label}>
              <span className="text-muted-foreground">{role.label}</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {role.optional && <SelectItem value="" className="text-xs">—</SelectItem>}
              {channels.map((c) => (
                <SelectItem key={c.id} value={c.id} className="text-xs">
                  <span className="inline-block size-2 rounded-full" style={{ background: c.color }} /> {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ))}
        {decoder.protocol === "uart" && (
          <Select value={String(decoder.baud)} items={BAUD_ITEMS} onValueChange={(v) => v !== null && onDecoderChange({ ...decoder, baud: Number(v) })}>
            <SelectTrigger size="sm" className="h-6 w-28 shrink-0 text-[0.6875rem] tabular-nums" aria-label="Baud">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {BAUDS.map((b) => (
                <SelectItem key={b} value={String(b)} className="text-xs tabular-nums">
                  {b} Bd
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {decoder.protocol === "uart" && (
          <Select
            value={`${decoder.frame}${decoder.invert ? "/inv" : ""}`}
            items={FRAME_ITEMS}
            onValueChange={(v) => v !== null && onDecoderChange({ ...decoder, frame: v.replace("/inv", ""), invert: v.endsWith("/inv") })}
          >
            <SelectTrigger size="sm" className="h-6 w-24 text-[0.6875rem] tabular-nums" aria-label="Frame">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {FRAME_ITEMS.map((f) => (
                <SelectItem key={f.value} value={f.value} className="text-xs tabular-nums">
                  {f.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {decoder.protocol === "spi" && (
          <Select value={`${decoder.cpol}${decoder.cpha}`} items={MODE_ITEMS} onValueChange={(v) => v !== null && onDecoderChange({ ...decoder, cpol: Number(v[0]) as 0 | 1, cpha: Number(v[1]) as 0 | 1 })}>
            <SelectTrigger size="sm" className="h-6 w-20 text-[0.6875rem]" aria-label="SPI mode">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {["00", "01", "10", "11"].map((m) => (
                <SelectItem key={m} value={m} className="text-xs">
                  Mode {Number(m[0]) * 2 + Number(m[1])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {decoder.protocol === "spi" && (
          <Select
            value={`${decoder.spiBits ?? 8}${decoder.lsbFirst ? "l" : "m"}`}
            items={WORD_ITEMS}
            onValueChange={(v) => v !== null && onDecoderChange({ ...decoder, spiBits: Number.parseInt(v, 10), lsbFirst: v.endsWith("l") })}
          >
            <SelectTrigger size="sm" className="h-6 w-24 text-[0.6875rem]" aria-label="SPI word">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {WORD_ITEMS.map((w) => (
                <SelectItem key={w.value} value={w.value} className="text-xs">
                  {w.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {decoder.protocol === "spi" && decoder.roles.cs && (
          <Select value={decoder.csActiveHigh ? "high" : "low"} items={CS_ITEMS} onValueChange={(v) => v !== null && onDecoderChange({ ...decoder, csActiveHigh: v === "high" })}>
            <SelectTrigger size="sm" className="h-6 w-20 text-[0.6875rem]" aria-label="Chip select polarity">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {CS_ITEMS.map((c) => (
                <SelectItem key={c.value} value={c.value} className="text-xs">
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {decoder.protocol !== "none" && (
          <Tooltip>
            <TooltipTrigger render={<Button variant={tableOpen ? "default" : "outline"} size="icon-xs" className="h-6" aria-pressed={tableOpen} onClick={toggleTable} aria-label="Frame table" />}>
              <TableIcon />
            </TooltipTrigger>
            <TooltipContent>{tableOpen ? "Hide the frame table" : "Show the decoded frames as a table"}</TooltipContent>
          </Tooltip>
        )}
        {decoder.protocol !== "none" && (
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger
                render={
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant={session.armed ? "default" : "outline"}
                        size="xs"
                        className={cn("h-6 max-w-48 shrink-0 px-1.5 text-[0.6875rem]", session.fired && "border-amber-500 text-amber-700 dark:text-amber-400")}
                        aria-label="Stop on"
                      />
                    }
                  >
                    <CrosshairIcon />
                    <span className="truncate">{session.armed ? `Stop on ${triggerText(session.trigger)}` : session.fired ? `Stopped: ${session.fired.why} · ${formatSI(session.fired.packet.start, "s", 4)}` : "Stop on…"}</span>
                  </DropdownMenuTrigger>
                }
              />
              <TooltipContent>{session.armed ? "Armed: the bench pauses on the first row that matches" : "Pause the bench on a bus event (single shot)"}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuGroup>
                <DropdownMenuLabel className="text-xs">Pause the bench on the next…</DropdownMenuLabel>
              </DropdownMenuGroup>
              <DropdownMenuRadioGroup value={session.armed ? session.trigger.kind : "off"} onValueChange={(v) => arm(v as TriggerKind)}>
                <DropdownMenuRadioItem value="error" className="text-xs">
                  row with an error
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="nack" className="text-xs">
                  NACK (address or byte refused)
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="match" className="text-xs" disabled={!session.query.trim()}>
                  <span className="truncate">row matching the search{session.query.trim() ? `: ${session.query.trim()}` : " (type one in the table)"}</span>
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="off" className="text-xs">
                  nothing (off)
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              {session.fired && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-xs" onClick={() => arm(session.trigger.kind)}>
                    Re-arm: {triggerText(session.trigger)}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Select value={String(span)} items={spanItems(span)} onValueChange={(v) => v !== null && onSpanChange(Number(v))}>
          <SelectTrigger size="sm" className="h-6 w-24 text-[0.6875rem] tabular-nums" aria-label="Span">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {spanItems(span).map((t) => (
              <SelectItem key={t.value} value={t.value} className="text-xs tabular-nums">
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Tooltip>
          <TooltipTrigger render={<Button variant={held ? "default" : "outline"} size="icon-xs" className="h-6" onClick={toggleHold} aria-label={held ? "Follow" : "Hold"} />}>
            {held ? <PlayIcon /> : <PauseIcon />}
          </TooltipTrigger>
          <TooltipContent>{held ? "Follow the newest samples again" : "Hold the screen (drag to pan, wheel to zoom)"}</TooltipContent>
        </Tooltip>
      </OverflowRow>
      <div className="relative min-h-0 flex-1">
        <canvas
          ref={canvas}
          className="block h-full w-full cursor-ew-resize touch-none text-foreground"
          onDoubleClick={(e) => apply(zoomTo(viewNow(), stepSpan(spanNow.current, e.altKey), fracAt(e.clientX)), false)}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={() => !drag.current && setHovered(null)}
        />
      </div>
      {decoder.protocol !== "none" && tableOpen && (
        <>
          <Splitter orientation="horizontal" label="Resize the frame table" className="relative h-px shrink-0 bg-border after:inset-x-0 after:-inset-y-1" {...table.splitter} />
          <FrameTable
            log={log}
            protocol={decoder.protocol as Packet["protocol"]}
            stack={stack}
            onStackChange={(id) => {
              session.setStack(decoder.protocol as Packet["protocol"], id)
              bump()
            }}
            meaningOf={meaningOf}
            query={session.query}
            onQueryChange={(q) => {
              session.setQuery(q)
              bump()
            }}
            lineColors={lineColors} packets={packets} version={logVersion} selected={selected} hovered={hovered} onSelect={selectPacket} onHover={setHovered} style={{ height: tableHeight }} className="shrink-0" />
        </>
      )}
    </div>
  )
}
