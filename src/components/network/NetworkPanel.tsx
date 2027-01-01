import * as React from "react"
import type { EspFlash } from "@/mcu/esp8266/chip"
import { BaseEdge, ConnectionMode, EdgeLabelRenderer, getBezierPath, getStraightPath, Handle, Position, ReactFlow, useViewport, type Edge, type EdgeProps, type FinalConnectionState, type Node, type NodeProps, type ReactFlowInstance } from "@xyflow/react"
import { CableIcon, ChevronRightIcon, CircleDotIcon, CpuIcon, GlobeIcon, LightbulbIcon, ListIcon, LockIcon, MonitorIcon, NetworkIcon, PauseIcon, PlayIcon, RouterIcon, SmartphoneIcon, SquareTerminalIcon, Trash2Icon, XIcon, type LucideIcon } from "lucide-react"
import { dotGridPosition, dotGridStyle } from "@/components/field/dot-grid"
import { useThemeName } from "@/components/field/field-palette"
import { ZoomControls } from "@/components/field/ZoomControls"
import { Button } from "@/components/ui/button"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuShortcut, ContextMenuTrigger } from "@/components/ui/context-menu"
import { OverflowRow } from "@/components/ui/overflow-row"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Splitter } from "@/components/ui/splitter"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { boardEnd, cableAt, changed, CHANNELS, datasetOf, isAppliance, DEFAULT_CHANNEL, distanceBetween, placedApart, securityOf, checkedNetwork, DEVICE_HEIGHT, DEVICE_WIDTH, freeSpot, hostProblem, maskOf, MAX_DEVICES, MAX_POOL, NET_LABELS, newDevice, parseMask, passwordProblem, plugged, poolOf, poolProblem, PORTS, ssidOf, ssidProblem, withDevice, without, type NetDevice, type NetDoc, type NetKind } from "@/net/doc"
import { EVERYONE, hops, phoneId, wirelessId, type Network, type PacketRow } from "@/net/network"
import { formatIp } from "@/net/packet"
import { BAND_LABELS, bandOf, DEFAULT_GENERATION, GENERATIONS, generationOf, has24, type Band, type Generation } from "@/net/generations"
import type { Security } from "@/net/security"
import { boardLevel, DEFAULT_DISTANCE, INTERFERENCE, MAX_DISTANCE, outOfReach, quality, routerLevel } from "@/net/signal"
import { useEvent } from "@/hooks/use-event"
import { KEYMAP, labelFor } from "@/lib/keymap"
import { browsingComputer } from "./browsing"
import { networkKey, type NetworkCommand } from "./network-keys"
import { PACKET_COLORS } from "./packet-colors"
import { PacketTable } from "./PacketTable"
import { Terminal } from "./Terminal"
import { bluetoothKey, wifiKey, wifiProblem } from "./problems"
import type { Bluetooth } from "@/net/ble/bluetooth"
import type { PanView } from "@/net/pan-view"
import { parseDataset } from "@/net/thread/dataset"
import type { Appliance, Appliances } from "@/net/thread/appliance"
import type { RadioKind } from "@/net/radio"
import { BLUETOOTH_PHONE, BluetoothPhone, bluetoothStatus } from "./BluetoothPhone"
import { toast } from "sonner"
import "./network.css"
import { BoardUpdate, type Update } from "./BoardUpdate"
import { ServerSettings } from "./ServerSettings"

const ICONS: Record<NetKind, LucideIcon> = { router: RouterIcon, switch: NetworkIcon, computer: MonitorIcon, bulb: LightbulbIcon, button: CircleDotIcon }
const KINDS: NetKind[] = ["router", "switch", "computer", "bulb", "button"]
const SNAP: [number, number] = [8, 8]
const DROP_RADIUS = 12
const HOP_MS = 500
const FAST_HOP_MS = 200
const LONG_QUEUE = 16
const MAX_HOPS = 60
const NOTHING: PacketRow[] = []
const WIFI = "wifi"
const AIR = "air"
const BOARD_GAP = 40
const DOTS = 16
const SECURITY: { value: Security | "open"; label: string; note: string }[] = [
  { value: "open", label: "Open, no password", note: "Anyone can join." },
  { value: "wep", label: "WEP", note: "From 1997, broken in minutes. The sketch needs WiFi.enableInsecureWEP()." },
  { value: "wpa", label: "WPA (TKIP)", note: "From 2003, no longer safe." },
  { value: "wpa-wpa2", label: "WPA + WPA2", note: "Lets old devices in too." },
  { value: "wpa2", label: "WPA2 (AES)", note: "The usual choice." },
  { value: "wpa2-wpa3", label: "WPA2 + WPA3", note: "New devices take WPA3, the rest WPA2." },
  { value: "wpa3", label: "WPA3", note: "The newest. Older boards cannot join." },
]
const CHANNEL_ITEMS = CHANNELS.map((n) => ({ value: String(n), label: String(n) }))
const FIRST_WEP_KEY = "12345"
const FIRST_PASSWORD = "12345678"
const NARROW_PX = 640
const PACKETS_PX = 160
const REFIT_MS = 80
const EDGE = 12
const LOW_PX = 280
const PACKETS_MIN = 72
const CARD_GAP = 16
const CONTROL = "h-6 px-2 text-[0.6875rem]"
const HINT = "Click a device to change its settings. To connect two devices, drag from a numbered port to another one."
const FIELD = "h-6 w-full min-w-0 rounded-md border bg-transparent px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive max-md:h-8 max-md:text-base"
function portsOn(kind: NetKind, side: Position): number[] {
  if (kind === "computer") return side === Position.Top ? [1] : []
  if (!PORTS[kind]) return []
  if (kind === "router") return side === Position.Bottom ? [1, 2, 3, 4] : []
  return side === Position.Top ? [1, 2, 3, 4] : [5, 6, 7, 8]
}

type Tone = "quiet" | "warning"
type BoardNode = Node<{ name: string; status: string; tone: Tone; phone?: boolean; wired?: boolean; taken?: number[] }, "board">
type DeviceNode = Node<{ kind: NetKind; name: string; address: string | null; taken: number[]; locked: boolean; status?: string; lit?: boolean; onPress?: () => void }, "device">
type CableEdge = Edge<{ flying?: PacketRow; ms?: number; wireless?: boolean; between?: boolean }, "cable">
type AnyNode = DeviceNode | BoardNode
/** A board with a radio (`flash` is what an update over the air fits in) or an Ethernet socket. */
export type NetBoard = { id: string; name: string; ref?: string; flash?: EspFlash; wired?: boolean; radios: readonly RadioKind[] }
const nodeOf = (b: NetBoard) => (b.wired ? boardEnd(b.id) : b.id)
type Props = {
  doc: NetDoc
  network: Network
  bluetooth: Bluetooth | null
  pan: PanView | null
  appliances: Appliances | null
  version: number
  boards: NetBoard[]
  onChange: (fn: (net: NetDoc) => NetDoc, merge?: string) => void
  history: { undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean }
  running: boolean
  onRun: (running: boolean) => void
  fullScreen: boolean
  onProblem: (key: string) => void
  onBrowse: (from: string, address: string) => void
}

const toneClass = (tone: Tone) => (tone === "warning" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")

function Ports({ kind, side, taken, name }: { kind: NetKind; side: Position; taken: number[]; name: string }) {
  return (
    <span className={cn("absolute inset-x-0 flex h-4 justify-center gap-1", side === Position.Top ? "-top-2" : "-bottom-2")}>
      {portsOn(kind, side).map((port) => {
        const used = taken.includes(port)
        return (
          <Handle
            key={port}
            id={String(port)}
            type="source"
            position={side}
            title={`${name}, port ${port}: ${used ? "taken, drag to move the cable" : "free, drag to connect"}`}
            className={cn(
              "network-port relative! inset-auto! flex! size-4! transform-none! items-center justify-center rounded-[4px]! border! text-[9px] leading-none font-medium tabular-nums",
              used ? "border-foreground! bg-foreground! text-background" : "border-muted-foreground/60! bg-background! text-muted-foreground hover:border-foreground! hover:text-foreground",
            )}
          >
            <span className="pointer-events-none">{port}</span>
          </Handle>
        )
      })}
    </span>
  )
}

function NodeCard({ icon: Icon, name, status, tone = "quiet", lit, onPress, selected, dashed, children }: { icon: LucideIcon; lit?: boolean; onPress?: (() => void) | null; name: string; status: string; tone?: Tone; selected?: boolean; dashed?: boolean; children: React.ReactNode }) {
  return (
    <div style={{ width: DEVICE_WIDTH, height: DEVICE_HEIGHT }} className={cn("relative flex items-center gap-2 rounded-md border bg-card px-2.5 text-card-foreground", dashed && "border-dashed", selected ? "border-foreground ring-1 ring-foreground" : "hover:border-muted-foreground/60")}>
      {onPress === undefined ? (
        <Icon className={cn("size-4 shrink-0", lit ? "fill-amber-300 text-amber-600 dark:text-amber-300" : "text-muted-foreground")} />
      ) : (
        <Button size="icon-sm" variant="outline" className="nodrag -ml-1 shrink-0 rounded-full" aria-label={`Press ${name}`} title="Press" disabled={!onPress} onClick={onPress ?? undefined}>
          <Icon />
        </Button>
      )}
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-xs font-medium">{name}</span>
        <span className={cn("block truncate text-[0.6875rem] tabular-nums", toneClass(tone))}>{status}</span>
      </span>
      {children}
    </div>
  )
}

function applianceStatus(thing: Appliance | null | undefined, pan: PanView | null, id: string, running: boolean): string {
  if (!thing) return "no network set"
  if (!running) return "not running"
  if (thing.state !== "child") return "looking for a network"
  return thing.kind === "bulb" ? `${thing.on ? "on" : "off"}, ch. ${pan?.nodes.get(id)?.channel ?? "?"}` : `Thread, ch. ${pan?.nodes.get(id)?.channel ?? "?"}`
}

function DeviceCard({ data, selected }: NodeProps<DeviceNode>) {
  if (data.kind === "bulb" || data.kind === "button")
    return (
      <NodeCard icon={ICONS[data.kind]} lit={data.lit} name={data.name} status={data.status ?? ""} onPress={data.kind === "button" ? (data.onPress ?? null) : undefined} selected={selected} dashed>
        <Handle id={AIR} type="source" position={Position.Right} isConnectable={false} className="opacity-0" />
      </NodeCard>
    )
  const lost = data.kind !== "switch" && !data.address
  return (
    <NodeCard icon={ICONS[data.kind]} name={data.name} status={data.kind === "switch" ? `${data.taken.length} of ${PORTS.switch} ports` : (data.address ?? "no address")} tone={lost ? "warning" : "quiet"} selected={selected}>
      {data.locked && <LockIcon className="ml-auto size-3 shrink-0 text-muted-foreground" aria-label="Wi-Fi with a password" />}
      <Ports kind={data.kind} side={Position.Top} taken={data.taken} name={data.name} />
      <Ports kind={data.kind} side={Position.Bottom} taken={data.taken} name={data.name} />
      {data.kind === "router" && <Handle id={WIFI} type="source" position={Position.Right} isConnectable={false} className="opacity-0" />}
    </NodeCard>
  )
}

function Cable({ id, source, sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, selected, data }: EdgeProps<CableEdge>) {
  const half = DEVICE_WIDTH / 2
  const [path] = data?.between ? getStraightPath({ sourceX: sourceX - half, sourceY, targetX: targetX - half, targetY }) : getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition })
  const flying = data?.flying
  return (
    <>
      <BaseEdge id={id} path={path} style={{ stroke: selected || flying ? "var(--primary)" : "var(--muted-foreground)", strokeWidth: selected ? 2.5 : 1.5, strokeDasharray: data?.wireless ? "2 6" : undefined, strokeLinecap: "round" }} />
      {flying && (
        <EdgeLabelRenderer>
          <span key={flying.n} className={cn("network-packet", PACKET_COLORS[flying.kind])} style={{ offsetPath: `path("${path}")`, animationDuration: `${data.ms}ms`, animationDirection: flying.from === source ? "normal" : "reverse" }}>
            {flying.kind}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  )
}

const portsTaken = (doc: NetDoc, id: string) => doc.cables.flatMap((c) => (c.a === id ? [c.aPort] : c.b === id ? [c.bPort] : []))

function usePlayback(network: Network) {
  const [queue, setQueue] = React.useState<PacketRow[][]>([])
  const seen = React.useRef<number | null>(null)
  const ms = queue.length > LONG_QUEUE ? FAST_HOP_MS : HOP_MS
  const current = queue[0]
  React.useEffect(() => {
    if (!current) return
    const timer = window.setTimeout(() => setQueue((q) => q.slice(1)), ms)
    return () => window.clearTimeout(timer)
  }, [current, ms])
  const play = React.useCallback((replace = false) => {
    const first = seen.current === null
    const rows = network.log.filter((r) => r.n > (seen.current ?? 0))
    seen.current = network.log.at(-1)?.n ?? seen.current ?? 0
    if (first || !rows.length || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    setQueue((q) => [...(replace ? [] : q), ...hops(rows)].slice(-MAX_HOPS))
  }, [network])
  return { flying: current ?? NOTHING, ms, play }
}

const BOARD_SIDES = [Position.Top]

function BoardCard({ data, selected }: NodeProps<BoardNode>) {
  return (
    <NodeCard icon={data.phone ? SmartphoneIcon : CpuIcon} name={data.name} status={data.status} tone={data.tone} selected={selected} dashed>
      {data.wired ? (
        BOARD_SIDES.map((side) => <Ports key={side} kind="computer" side={side} taken={data.taken ?? []} name={data.name} />)
      ) : (
        <>
          <Handle id={WIFI} type="source" position={Position.Left} isConnectable={false} className="opacity-0" />
          <Handle id={AIR} type="source" position={Position.Right} isConnectable={false} className="opacity-0" />
        </>
      )}
    </NodeCard>
  )
}

function Dots() {
  const { x, y, zoom } = useViewport()
  const dots = dotGridStyle(DOTS, zoom)
  return <div aria-hidden className="react-flow__background pointer-events-none absolute inset-0" style={{ backgroundImage: dots.backgroundImage, backgroundSize: dots.backgroundSize, backgroundPosition: dotGridPosition(dots, x, y) }} />
}

function Zoom({ flow }: { flow: ReactFlowInstance<AnyNode, CableEdge> | null }) {
  const { zoom } = useViewport()
  return <ZoomControls shortcuts={false} className="absolute bottom-3 left-3 z-5" scale={zoom} onZoomIn={() => void flow?.zoomIn()} onZoomOut={() => void flow?.zoomOut()} onReset={() => void flow?.fitView(FIT)} />
}

const FIT = { maxZoom: 1, padding: 20 }

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = React.useState({ width: 0, height: 0 })
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight })
    measure()
    const seen = new ResizeObserver(measure)
    seen.observe(el)
    return () => seen.disconnect()
  }, [ref])
  return size
}

/** What a board is on IEEE 802.15.4, in a few words. */
function panStatus(pan: PanView | null, id: string, nameOf?: (id: string) => string): string | null {
  const node = pan?.nodes.get(id)
  if (!pan || !node) return null
  const thread = pan.threadRole(id)
  if (!thread) return `802.15.4, ch. ${node.channel}`
  if (thread.role === "joining") return "joining a Thread network"
  return thread.role === "child" && thread.parent && nameOf ? `Thread child of ${nameOf(thread.parent)}` : `Thread ${thread.role}`
}
function boardStatus(network: Network, bluetooth: Bluetooth | null, pan: PanView | null, { id, wired }: NetBoard, running: boolean): { status: string; tone: Tone } {
  if (wired) {
    const cable = network.wiredOf(id)
    if (!cable) return { status: "no cable", tone: "quiet" }
    return { status: running ? (cable.ip ?? "no address yet") : "not running", tone: "quiet" }
  }
  const joined = network.boardOf(id)
  const spot = network.hotspotOf(id)
  if (joined) return { status: joined.ip ?? "getting an address", tone: "quiet" }
  if (spot) return { status: `${spot.mesh ? "Mesh" : "Wi-Fi"} “${spot.ssid}”`, tone: "quiet" }
  if (network.memberOf(id)) return { status: "on a board’s Wi-Fi", tone: "quiet" }
  if (network.talksNow(id)) return { status: "ESP-NOW", tone: "quiet" }
  if (bluetooth?.found.has(id) || bluetooth?.phones.has(id)) return { status: `Bluetooth “${bluetooth.nameOf(id) ?? "no name"}”`, tone: "quiet" }
  const mesh = panStatus(pan, id)
  if (mesh) return { status: mesh, tone: "quiet" }
  return running ? { status: "not on Wi-Fi", tone: "warning" } : { status: "not running", tone: "quiet" }
}

const NODE_TYPES = { device: DeviceCard, board: BoardCard }
const EDGE_TYPES = { cable: Cable }

const sound = (net: NetDoc) => checkedNetwork(net) ?? net

export default function NetworkPanel({ doc: saved, network, bluetooth, pan, appliances, version, boards, onChange: save, history, running, onRun, fullScreen, onProblem, onBrowse }: Props) {
  const doc = React.useMemo(() => sound(saved), [saved])
  const onChange = (fn: (net: NetDoc) => NetDoc, merge?: string) => save((net) => fn(sound(net)), merge)
  const [, refresh] = React.useReducer((n: number) => n + 1, 0)
  const [nodes, setNodes] = React.useState<AnyNode[]>([])
  const [edges, setEdges] = React.useState<CableEdge[]>([])
  const [flow, setFlow] = React.useState<ReactFlowInstance<AnyNode, CableEdge> | null>(null)
  const theme = useThemeName()
  const { flying, ms, play } = usePlayback(network)
  const root = React.useRef<HTMLDivElement>(null)
  const canvas = React.useRef<HTMLDivElement>(null)
  const card = React.useRef<HTMLDivElement>(null)
  const size = useSize(root)
  const field = useSize(canvas)
  const narrow = size.width < NARROW_PX
  const low = field.height < LOW_PX
  const [packetsOpen, setPacketsOpen] = React.useState(false)
  const [packetsWanted, setPacketsWanted] = React.useState(PACKETS_PX)
  const packetsMax = Math.max(PACKETS_MIN, Math.round(size.height * 0.6))
  const packetsHeight = Math.min(packetsWanted, packetsMax)
  const [terminal, setTerminal] = React.useState<string | null>(null)
  const added = React.useRef<string | null>(null)

  const applianceData = useEvent((d: NetDevice) => {
    if (!isAppliance(d)) return {}
    const thing = appliances?.get(d.id)
    return { status: applianceStatus(thing, pan, d.id, running), lit: thing?.kind === "bulb" && thing.on, onPress: running && thing?.state === "child" ? () => thing.press() : undefined }
  })
  React.useLayoutEffect(() => {
    network.apply(doc)
    play()
    const right = Math.max(...doc.devices.map((d) => d.x + DEVICE_WIDTH), 0) + BOARD_GAP * 2
    const top = Math.min(...doc.devices.map((d) => d.y), Infinity)
    const fresh = added.current
    added.current = null
    setNodes((before) => {
      const kept = new Map(before.map((n) => [n.id, n]))
      const devices = doc.devices.map((d): AnyNode => ({
        ...(kept.get(d.id) as DeviceNode | undefined),
        id: d.id,
        type: "device",
        position: { x: d.x, y: d.y },
        data: { kind: d.kind, name: d.name, address: network.addressOf(d.id), taken: portsTaken(doc, d.id), locked: d.wifi !== false && !!d.password, ...applianceData(d) },
        selected: fresh ? d.id === fresh : !!kept.get(d.id)?.selected,
      }))
      const wireless = boards.map((b, i): AnyNode => {
        const before = kept.get(nodeOf(b)) as BoardNode | undefined
        return {
          ...before,
          id: nodeOf(b),
          type: "board",
          deletable: false,
          position: before?.position ?? { x: right, y: (Number.isFinite(top) ? top : 0) + i * (DEVICE_HEIGHT + BOARD_GAP) },
          data: { name: b.name, ...boardStatus(network, bluetooth, pan, b, running), wired: b.wired, taken: portsTaken(doc, nodeOf(b)) },
          selected: !fresh && !!before?.selected,
        }
      })
      const phones = boards.flatMap((b): AnyNode[] => {
        const spot = network.hotspotOf(b.id)
        const by = wireless.find((n) => n.id === nodeOf(b))!
        const before = kept.get(phoneId(b.id)) as BoardNode | undefined
        return spot?.expectsPhone ? [{ ...before, id: phoneId(b.id), type: "board", deletable: false, position: before?.position ?? { x: by.position.x + DEVICE_WIDTH + BOARD_GAP * 2, y: by.position.y }, data: { name: "Phone", status: spot.phone ?? "joining", tone: "quiet", phone: true }, selected: !fresh && !!before?.selected }] : []
      })
      const bench = [...devices, ...wireless, ...phones]
      if (!bluetooth || !(bluetooth.found.size || bluetooth.phones.size)) return bench
      const held = kept.get(BLUETOOTH_PHONE) as BoardNode | undefined
      const spot = { x: right + DEVICE_WIDTH + BOARD_GAP * 2, y: Number.isFinite(top) ? top : 0 }
      return [...bench, { ...held, id: BLUETOOTH_PHONE, type: "board", deletable: false, position: held?.position ?? freeSpot(bench.map((n) => n.position), spot.x, spot.y), data: { name: "Phone", status: bluetoothStatus(bluetooth), tone: "quiet", phone: true }, selected: !fresh && !!held?.selected }]
    })
    setEdges((before) => {
      const picked = new Set(before.filter((e) => e.selected).map((e) => e.id))
      const cables = doc.cables.map((c): CableEdge => ({ id: c.id, type: "cable", source: c.a, sourceHandle: String(c.aPort), target: c.b, targetHandle: String(c.bPort), data: {}, selected: !fresh && picked.has(c.id) }))
      const waves = boards.flatMap((b): CableEdge[] => {
        const joined = network.boardOf(b.id)
        return joined ? [{ id: wirelessId(b.id), type: "cable", source: joined.ap, sourceHandle: WIFI, target: b.id, targetHandle: WIFI, data: { wireless: true }, selectable: false, deletable: false }] : []
      })
      const air = boards.flatMap((b): CableEdge[] => {
        const wave = (id: string, target: string, targetHandle = WIFI): CableEdge => ({ id, type: "cable", source: b.id, sourceHandle: AIR, target, targetHandle, data: { wireless: true }, selectable: false, deletable: false })
        const members = boards.filter((m) => network.memberOf(m.id) === b.id).map((m) => wave(`member:${m.id}`, m.id, AIR))
        return network.hotspotOf(b.id)?.expectsPhone ? [wave(`guest:${b.id}`, phoneId(b.id)), ...members] : members
      })
      const bonds = [...(bluetooth?.phones ?? [])].filter(([, p]) => p.phase !== "closed").map(([id]): CableEdge => ({ id: `ble:${id}`, type: "cable", source: id, sourceHandle: AIR, target: BLUETOOTH_PHONE, targetHandle: WIFI, data: { wireless: true }, selectable: false, deletable: false }))
      const mesh = (pan?.links ?? []).filter(({ a, b, reached }) => reached && [a, b].every((id) => boards.some((x) => nodeOf(x) === id) || doc.devices.some((d) => d.id === id))).map(({ a, b }): CableEdge => ({ id: `pan:${a}/${b}`, type: "cable", source: a, sourceHandle: AIR, target: b, targetHandle: AIR, data: { wireless: true, between: true }, selectable: false, deletable: false }))
      return [...cables, ...waves, ...air, ...bonds, ...mesh]
    })
    refresh()
  }, [network, bluetooth, pan, appliances, doc, play, version, boards, running])
  React.useEffect(() => {
    if (!bluetooth || !running) return
    bluetooth.listen(true)
    return () => bluetooth.listen(false)
  }, [bluetooth, running])

  const pickedNodes = nodes.filter((n) => n.selected)
  const pickedEdges = edges.filter((e) => e.selected)
  const single = pickedNodes.length + pickedEdges.length === 1
  const device = single ? doc.devices.find((d) => d.id === pickedNodes[0]?.id) : undefined
  const cable = single ? doc.cables.find((c) => c.id === pickedEdges[0]?.id) : undefined
  const board = single ? boards.find((b) => nodeOf(b) === pickedNodes[0]?.id) : undefined
  const phone = single && pickedNodes[0]?.id === BLUETOOTH_PHONE ? bluetooth : null
  const cabledNode = device?.id ?? (board?.wired ? nodeOf(board) : undefined)
  const nameOf = (id: string) => (id === EVERYONE ? "Everyone" : (doc.devices.find((d) => d.id === id)?.name ?? boards.find((b) => b.id === id || nodeOf(b) === id)?.name ?? (id === BLUETOOTH_PHONE || boards.some((b) => phoneId(b.id) === id) ? "Phone" : "?")))

  const nodeBox = (id: string) => [...(canvas.current?.querySelectorAll<HTMLElement>(".react-flow__node") ?? [])].find((el) => el.dataset.id === id)?.getBoundingClientRect()
  const showNode = (id: string) =>
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const node = nodeBox(id)
        const area = canvas.current?.getBoundingClientRect()
        const over = card.current?.getBoundingClientRect()
        if (!flow || !node || !area) return
        const right = (over && !narrow ? over.left : area.right) - CARD_GAP
        const bottom = (over && narrow ? over.top : area.bottom) - CARD_GAP
        const shift = (from: number, to: number, low: number, high: number) => (to > high ? high - to : from < low ? low - from : 0)
        const dx = shift(node.left, node.right, area.left + CARD_GAP, right)
        const dy = shift(node.top, node.bottom, area.top + CARD_GAP, bottom)
        if (!dx && !dy) return
        const at = flow.getViewport()
        void flow.setViewport({ ...at, x: at.x + dx, y: at.y + dy }, { duration: 150 })
      }),
    )
  React.useEffect(() => {
    if (!flow || !field.width || !field.height) return
    const timer = window.setTimeout(() => {
      const area = canvas.current?.getBoundingClientRect()
      if (!area) return
      const outside = [...(canvas.current?.querySelectorAll(".react-flow__node") ?? [])].some((el) => {
        const n = el.getBoundingClientRect()
        return n.left < area.left + EDGE || n.right > area.right - EDGE || n.top < area.top + EDGE || n.bottom > area.bottom - EDGE
      })
      if (outside) void flow.fitView(FIT)
    }, REFIT_MS)
    return () => window.clearTimeout(timer)
  }, [flow, field.width, field.height])
  const deselect = () => {
    setNodes((now) => now.map((n) => (n.selected ? { ...n, selected: false } : n)))
    setEdges((now) => now.map((e) => (e.selected ? { ...e, selected: false } : e)))
  }

  const add = (kind: NetKind, at?: { x: number; y: number }) => {
    if (!flow || !canvas.current) return
    const box = canvas.current.getBoundingClientRect()
    const middle = flow.screenToFlowPosition(at ?? { x: box.left + box.width / 2, y: box.top + box.height / 2 })
    const spot = freeSpot(nodes.map((n) => n.position), Math.round((middle.x - DEVICE_WIDTH / 2) / SNAP[0]) * SNAP[0], Math.round((middle.y - DEVICE_HEIGHT / 2) / SNAP[1]) * SNAP[1])
    const id = crypto.randomUUID()
    added.current = id
    onChange((net) => withDevice(net, newDevice(net, kind, id, spot.x, spot.y)))
    showNode(id)
  }
  const holdFocus = () => root.current?.focus({ preventScroll: true })
  const remove = (ids: string[]) => {
    const kept = ids.filter((id) => doc.devices.some((d) => d.id === id) || doc.cables.some((c) => c.id === id))
    if (!kept.length) return
    onChange((net) => kept.reduce(without, net))
    holdFocus()
  }
  const removable = [...pickedNodes, ...pickedEdges].map((x) => x.id).filter((id) => doc.devices.some((d) => d.id === id) || doc.cables.some((c) => c.id === id))
  const command = (name: NetworkCommand) => {
    if (name === "remove") remove(removable)
    else if (name === "selectAll") {
      setNodes((now) => now.map((n) => ({ ...n, selected: true })))
      setEdges((now) => now.map((e) => ({ ...e, selected: e.selectable !== false })))
    } else {
      deselect()
      holdFocus()
    }
  }
  const onLooseKey = useEvent((e: KeyboardEvent) => {
    if (e.target === document.body) networkKey(e, command)
  })
  React.useEffect(() => {
    if (!fullScreen) return
    window.addEventListener("keydown", onLooseKey)
    return () => window.removeEventListener("keydown", onLooseKey)
  }, [fullScreen, onLooseKey])
  const keepPlaces = (nodes: AnyNode[], merge?: string) => {
    const moved = nodes.filter((n) => doc.devices.some((d) => d.id === n.id && (d.x !== Math.round(n.position.x) || d.y !== Math.round(n.position.y))))
    if (moved.length) onChange((net) => moved.reduce((n, m) => changed(n, m.id, { x: Math.round(m.position.x), y: Math.round(m.position.y) }), net), merge)
  }
  const [menuAt, setMenuAt] = React.useState({ x: 0, y: 0 })
  const pickForMenu = (e: React.MouseEvent) => {
    setMenuAt({ x: e.clientX, y: e.clientY })
    const el = e.target as HTMLElement
    const id = el.closest<HTMLElement>(".react-flow__node, .react-flow__edge")?.dataset.id
    if (!id) return deselect()
    if ([...pickedNodes, ...pickedEdges].some((x) => x.id === id)) return
    setNodes((now) => now.map((n) => ({ ...n, selected: n.id === id })))
    setEdges((now) => now.map((x) => ({ ...x, selected: x.id === id && x.selectable !== false })))
  }
  const connect = (a: string, aPort: number, b: string, bPort?: number) => {
    const id = crypto.randomUUID()
    const { refusal } = plugged(doc, id, a, aPort, b, bPort)
    if (refusal) toast.error("Not connected", { description: refusal })
    onChange((net) => plugged(net, id, a, aPort, b, bPort).net)
  }
  const dropped = (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
    if (state.isValid || !state.fromNode || !state.fromHandle) return
    const at = "changedTouches" in event ? event.changedTouches[0] : event
    const card = document.elementFromPoint(at.clientX, at.clientY)?.closest<HTMLElement>(".react-flow__node")
    const id = card?.dataset.id
    const kind = doc.devices.find((d) => d.id === id)?.kind ?? (boards.some((b) => b.wired && nodeOf(b) === id) ? "computer" : undefined)
    const y = nodes.find((n) => n.id === id)?.position.y
    if (!id || !kind || y === undefined) return
    const facing = state.fromNode.position.y > y ? [Position.Bottom, Position.Top] : [Position.Top, Position.Bottom]
    const taken = portsTaken(doc, id)
    const port = facing.flatMap((side) => portsOn(kind, side)).find((p) => !taken.includes(p))
    connect(state.fromNode.id, Number(state.fromHandle.id), id, port)
  }

  const viewer = browsingComputer(doc, network)
  const title = device ? NET_LABELS[device.kind] : board ? "Board" : phone ? "Phone" : "Cable"
  return (
    <div ref={root} data-slot="network-panel" className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-card text-[0.6875rem] text-card-foreground outline-none" tabIndex={-1} onKeyDown={(e) => networkKey(e.nativeEvent, command)} onKeyUp={(e) => e.key.startsWith("Arrow") && keepPlaces(pickedNodes, "nudge")}>
      <OverflowRow leadMin={narrow ? 236 : 340} label="More network controls">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]" role="toolbar" aria-label="Network">
          {fullScreen && boards.length > 0 && (
            <Button size="xs" className={CONTROL} onClick={() => onRun(!running)}>
              {running ? <PauseIcon /> : <PlayIcon />} {running ? "Pause" : "Run"}
            </Button>
          )}
          {!narrow && <span className="shrink-0 pr-1 pl-1 text-muted-foreground">Add device</span>}
          {KINDS.map((kind) => {
            const Icon = ICONS[kind]
            return (
            <Button key={kind} variant="outline" size="xs" className={CONTROL} disabled={!flow || doc.devices.length >= MAX_DEVICES} onClick={() => add(kind)} aria-label={`Add ${NET_LABELS[kind].toLowerCase()}`} title={`Add ${NET_LABELS[kind].toLowerCase()}`}>
              <Icon /> {!narrow && NET_LABELS[kind]}
            </Button>
            )
          })}
          {!narrow && <span className="ml-2 min-w-0 truncate text-muted-foreground" title={HINT}>{HINT}</span>}
        </div>
        <Button variant={packetsOpen ? "default" : "outline"} size="xs" className={CONTROL} aria-pressed={packetsOpen} onClick={() => setPacketsOpen(!packetsOpen)}>
          <ListIcon /> Packets
        </Button>
      </OverflowRow>
      <div ref={canvas} className="relative min-h-0 min-w-0 flex-1 bg-background">
        <ContextMenu>
        <ContextMenuTrigger className="absolute inset-0" onContextMenuCapture={pickForMenu}>
        <ReactFlow
          nodes={nodes}
          edges={flying.length ? edges.map((e) => ({ ...e, data: { ...e.data, flying: flying.find((r) => r.cable === e.id), ms } })) : edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onInit={setFlow}
          onNodesChange={(changes) => setNodes((now) => changes.applyTo(now))}
          onEdgesChange={(changes) => setEdges((now) => changes.applyTo(now))}
          onNodeClick={(_, node) => showNode(node.id)}
          onNodeDragStop={(_, __, moved) => keepPlaces(moved)}
          onConnect={(c) => connect(c.source, Number(c.sourceHandle), c.target, Number(c.targetHandle))}
          onConnectEnd={dropped}
          connectionMode={ConnectionMode.Loose}
          connectionRadius={DROP_RADIUS}
          deleteKeyCode={null}
          panActivationKeyCode={null}
          elevateEdgesOnSelect={false}
          proOptions={{ hideAttribution: true }}
          forceColorMode={theme}
          snapToGrid
          snapGrid={SNAP}
          fitView
          fitViewOptions={FIT}
        >
          <Dots />
          {!(narrow && low) && <Zoom flow={flow} />}
        </ReactFlow>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-56" finalFocus={root}>
          {device?.kind === "computer" && (
            <>
              <ContextMenuItem onClick={() => onBrowse(device.id, "")}>
                <GlobeIcon /> Open browser
              </ContextMenuItem>
              <ContextMenuItem onClick={() => setTerminal(device.id)}>
                <SquareTerminalIcon /> Open terminal
              </ContextMenuItem>
              <ContextMenuSeparator />
            </>
          )}
          {cabledNode && (
            <ContextMenuItem disabled={!portsTaken(doc, cabledNode).length} onClick={() => remove(doc.cables.filter((c) => c.a === cabledNode || c.b === cabledNode).map((c) => c.id))}>
              <CableIcon /> Unplug all cables
            </ContextMenuItem>
          )}
          {!pickedNodes.length &&
            !pickedEdges.length &&
            KINDS.map((kind) => {
              const Icon = ICONS[kind]
              return (
                <ContextMenuItem key={kind} disabled={doc.devices.length >= MAX_DEVICES} onClick={() => add(kind, menuAt)}>
                  <Icon /> Add {NET_LABELS[kind].toLowerCase()} here
                </ContextMenuItem>
              )
            })}
          {(cabledNode || !(pickedNodes.length + pickedEdges.length)) && <ContextMenuSeparator />}
          <ContextMenuItem disabled={!history.canUndo} onClick={history.undo}>
            Undo
            <ContextMenuShortcut>{labelFor(KEYMAP.undo)}</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem disabled={!history.canRedo} onClick={history.redo}>
            Redo
            <ContextMenuShortcut>{labelFor(KEYMAP.redo)}</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem onClick={() => command("selectAll")}>
            Select all
            <ContextMenuShortcut>{labelFor(KEYMAP.selectAll)}</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem onClick={() => void flow?.fitView(FIT)}>Fit to view</ContextMenuItem>
          {removable.length > 0 && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem variant="destructive" onClick={() => command("remove")}>
                <Trash2Icon /> Remove
                <ContextMenuShortcut>{labelFor(KEYMAP.remove)}</ContextMenuShortcut>
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
        </ContextMenu>
        {(device || board || cable || phone) && (
          <aside ref={card} aria-label={`${title} settings`} className={cn("absolute z-10 flex flex-col overflow-hidden border bg-card shadow-md", narrow ? (low ? "inset-0 border-0" : "inset-x-0 bottom-0 max-h-[65%] rounded-t-lg border-x-0 border-b-0") : "top-2 right-2 max-h-[calc(100%-1rem)] w-64 rounded-lg")}>
            <header className="flex h-8 shrink-0 items-center gap-1 border-b pr-1 pl-2.5">
              <h3 className="min-w-0 flex-1 truncate text-xs font-medium">{board ? board.name : title}</h3>
              {(device || cable) && (
                <Button variant="ghost" size="icon-xs" aria-label={device ? `Remove ${device.name}` : "Remove cable"} title="Remove (Delete)" onClick={() => remove([(device ?? cable)!.id])}>
                  <Trash2Icon />
                </Button>
              )}
              <Button variant="ghost" size="icon-xs" aria-label="Close settings" onClick={deselect}>
                <XIcon />
              </Button>
            </header>
            <div className="flex min-h-0 flex-col gap-2 overflow-x-hidden overflow-y-auto p-2.5">
              {device && isAppliance(device) ? (
                <>
                  <ApplianceSettings key={device.id} device={device} thing={appliances?.get(device.id)} status={applianceStatus(appliances?.get(device.id), pan, device.id, running)} running={running} onPatch={(patch) => onChange((net) => changed(net, device.id, patch), "name" in patch ? `name:${device.id}` : undefined)} />
                  {pan && <PanInfo pan={pan} id={device.id} nameOf={nameOf} />}
                  <Distances pan={pan} from={device.id} others={[...boards.filter((b) => b.radios.includes("pan")), ...doc.devices.filter((d) => isAppliance(d) && d.id !== device.id)]} doc={doc} onChange={onChange} />
                </>
              ) : device ? (
                <DeviceSettings
                  key={device.id}
                  device={device}
                  doc={doc}
                  network={network}
                  onPatch={(patch) => onChange((net) => changed(net, device.id, patch), "name" in patch ? `name:${device.id}` : undefined)}
                  onBrowse={() => onBrowse(device.id, "")}
                  onTerminal={() => setTerminal(device.id)}
                  boards={boards}
                  busy={flying.length > 0}
                  onPinged={(first) => (play(first), refresh())}
                />
              ) : board ? (
                <>
                  <BoardInfo pan={pan} board={board} doc={doc} network={network} running={running} onUpdate={viewer ? (image, password, onProgress) => network.updateBoard(viewer.id, board.id, image, password, onProgress) : undefined} bluetooth={bluetooth} onProblem={() => onProblem(wifiKey(board.id))} onOpen={viewer ? (address) => onBrowse(viewer.id, address) : undefined} onPhone={(address) => onBrowse(phoneId(board.id), address)} nameOf={nameOf} />
                  {!board.wired && <Distances pan={pan} from={board.id} others={[...boards.filter((b) => !b.wired && b.id !== board.id), ...(board.radios.includes("pan") ? doc.devices.filter(isAppliance) : [])]} doc={doc} onChange={onChange} />}
                </>
              ) : phone ? (
                <>
                  <BluetoothPhone bluetooth={phone} boards={boards} onProblem={(id) => onProblem(bluetoothKey(id))} />
                  <PhoneDistances bluetooth={phone} boards={boards} doc={doc} onChange={onChange} />
                </>
              ) : cable ? (
                <ul className="flex flex-col gap-1">
                  {[{ id: cable.a, port: cable.aPort }, { id: cable.b, port: cable.bPort }].map((end) => (
                    <li key={end.id} className="flex items-center gap-1.5">
                      <CableIcon className="size-3 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{nameOf(end.id)}</span>
                      <span className="text-muted-foreground">port {end.port}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </aside>
        )}
      </div>
      {packetsOpen && (
        <div className="relative flex shrink-0 flex-col border-t" style={{ height: packetsHeight }}>
          <Splitter
            orientation="horizontal"
            label="Resize packets"
            className="absolute inset-x-0 -top-1 z-10 h-2 after:inset-x-0 after:top-1/2 after:h-0.5 after:-translate-y-1/2 max-md:h-3"
            value={packetsHeight}
            min={PACKETS_MIN}
            max={packetsMax}
            start={() => packetsHeight}
            onDrag={(moved, start) => setPacketsWanted(Math.max(PACKETS_MIN, Math.min(packetsMax, start - moved)))}
            onDrop={(moved, start) => setPacketsWanted(Math.max(PACKETS_MIN, Math.min(packetsMax, start - moved)))}
            onCancel={() => {}}
            onStep={(d) => setPacketsWanted(Math.max(PACKETS_MIN, Math.min(packetsMax, packetsHeight + d * 16)))}
            onReset={() => setPacketsWanted(PACKETS_PX)}
          />
          <PacketTable rows={network.log} flying={flying} nameOf={nameOf} narrow={narrow} onClear={() => (network.clearLog(), refresh())} />
        </div>
      )}
      {terminal && <Terminal key={terminal} name={nameOf(terminal)} narrow={narrow} devices={boards.flatMap((b) => { const ip = network.addressOfBoard(b.id); return ip ? [{ id: b.id, name: b.name, ip }] : [] })} open={(request, on) => network.openLine(terminal, request, on)} onClose={() => setTerminal(null)} />}
    </div>
  )
}

type SettingsProps = { device: NetDevice; doc: NetDoc; network: Network; onPatch: (patch: Partial<NetDevice>) => void; onBrowse: () => void; onTerminal: () => void; boards: NetBoard[]; busy: boolean; onPinged: (first: boolean) => void }

function DeviceSettings({ device, doc, network, onPatch, onBrowse, onTerminal, boards, busy, onPinged }: SettingsProps) {
  const [, redraw] = React.useReducer((n: number) => n + 1, 0)
  const { target, sending, result } = network.pingOf(device.id)
  const id = React.useId()
  const address = network.addressOf(device.id)
  const others = [...doc.devices, ...boards].flatMap((d) => {
    const ip = d.id === device.id ? null : (network.addressOf(d.id) ?? network.addressOfBoard(d.id))
    return ip ? [{ id: d.id, name: d.name, ip }] : []
  })
  const ping = async (ip: string) => {
    const answer = network.pingAgain(device.id, ip)
    onPinged(true)
    await answer
    onPinged(false)
  }
  const security = securityOf(device)
  const band = bandOf(device)
  const [more, setMore] = React.useState(!!(device.generation || device.band || device.channel || device.distance || device.interference))
  const tune = (patch: { generation?: Generation; band?: Band }) => {
    const next = { ...device, ...patch }
    onPatch({ ...patch, ...(bandOf(next) === "6" && security !== "wpa3" && { security: "wpa3", password: passwordProblem(device.password ?? "", "wpa3") ? FIRST_PASSWORD : device.password }) })
  }
  const secure = (next: Security | "open") => {
    if (next === "open") return onPatch({ password: undefined, security: undefined })
    const kept = device.password && !passwordProblem(device.password, next) ? device.password : next === "wep" ? FIRST_WEP_KEY : FIRST_PASSWORD
    onPatch({ password: kept, security: next })
  }
  const mask = maskOf(device)
  const pool = poolOf(device)
  const maskField = (
    <CheckedField
      label="Mask"
      value={formatIp(mask)}
      check={(text) => {
        const next = parseMask(text)
        return next === null ? "Type a mask such as 255.255.255.0 or /24." : hostProblem(device.ip ?? "", next)
      }}
      onCommit={(text) => onPatch({ mask: formatIp(parseMask(text)!) })}
    />
  )
  return (
    <>
      <Row label="Name" htmlFor={`${id}-name`}>
        <input id={`${id}-name`} className={FIELD} value={device.name} maxLength={32} onChange={(e) => onPatch({ name: e.target.value })} />
      </Row>
      {device.kind === "router" && (
        <>
          <CheckedField label="Address" value={device.ip ?? ""} check={(ip) => hostProblem(ip, mask)} onCommit={(ip) => onPatch({ ip })} />
          {maskField}
          <Toggle label="Wi-Fi" checked={device.wifi !== false} onChange={(on) => onPatch({ wifi: on ? undefined : false })} />
          {device.wifi !== false && <CheckedField label="Wi-Fi name" value={ssidOf(device)} check={ssidProblem} onCommit={(ssid) => onPatch({ ssid })} />}
          {device.wifi !== false && (
            <>
              <Choice label="Security" value={security ?? "open"} items={band === "6" ? SECURITY.filter((s) => s.value === "wpa3") : SECURITY} onChange={secure} />
              {security && <CheckedField label="Password" value={device.password!} check={(text) => passwordProblem(text, security)} onCommit={(password) => onPatch({ password })} />}
              <Button type="button" variant="ghost" size="xs" className={cn(CONTROL, "-mx-1 self-start text-muted-foreground")} aria-expanded={more} onClick={() => setMore(!more)}>
                <ChevronRightIcon className={cn(more && "rotate-90")} /> More Wi-Fi settings
              </Button>
              {more && (
                <>
                  <Choice label="Version" value={device.generation ?? DEFAULT_GENERATION} items={GENERATIONS} onChange={(generation) => tune({ generation: generation === DEFAULT_GENERATION ? undefined : generation, band: undefined })} />
                  <Choice label="Band" value={band} items={generationOf(device.generation).bands.map((b) => ({ value: b, label: BAND_LABELS[b], note: has24(b) ? undefined : b === "6" ? "WPA3 only. A 2.4 GHz board cannot see it." : "A 2.4 GHz board cannot see it." }))} onChange={(b) => tune({ band: b })} />
                  {has24(band) && <Choice label="Channel" value={String(device.channel ?? DEFAULT_CHANNEL)} items={CHANNEL_ITEMS} onChange={(n) => onPatch({ channel: Number(n) === DEFAULT_CHANNEL ? undefined : Number(n) })} />}
                  {has24(band) && (
                    <>
                      <CheckedField label="Distance, m" value={String(device.distance ?? DEFAULT_DISTANCE)} hint={outOfReach(device.distance) ? "Too far: the boards cannot reach it." : `From the boards. ${formatDbm(routerLevel(device.distance))}, ${quality(routerLevel(device.distance))} signal.`} check={distanceProblem} onCommit={(text) => onPatch({ distance: Number(text) === DEFAULT_DISTANCE ? undefined : Number(text) })} />
                      <Choice label="Interference" value={device.interference ?? "none"} items={INTERFERENCE} onChange={(value) => onPatch({ interference: value === "none" ? undefined : value })} />
                    </>
                  )}
                </>
              )}
            </>
          )}
          <Toggle label="Give out addresses (DHCP)" checked={device.dhcp !== false} onChange={(dhcp) => onPatch({ dhcp })} />
          {device.dhcp !== false && (
            <>
              <CheckedField label="First" value={formatIp(pool.start)} check={(start) => poolProblem(device, start)} onCommit={(poolStart) => onPatch({ poolStart })} />
              <CheckedField label="How many" value={String(pool.size)} check={(n) => (/^\d+$/.test(n) && Number(n) >= 1 && Number(n) <= MAX_POOL ? null : `1 to ${MAX_POOL}.`)} onCommit={(n) => onPatch({ poolSize: Number(n) })} />
            </>
          )}
        </>
      )}
      {device.kind === "router" && (
        <>
          <Toggle label="MQTT broker" checked={device.mqtt !== false} onChange={(on) => onPatch({ mqtt: on ? undefined : false })} />
          {device.mqtt !== false && <p className="text-muted-foreground">Port 1883. Names of public brokers, such as broker.hivemq.com, lead here too.</p>}
        </>
      )}
      {device.kind === "computer" && (
        <>
          <Toggle label="Address from router (DHCP)" checked={!device.ip} onChange={(auto) => onPatch(auto ? { ip: undefined, mask: undefined, gateway: undefined } : { ip: address ?? "192.168.1.10", mask: network.maskOf(device.id) ?? undefined, gateway: network.gatewayOf(device.id) ?? undefined })} />
          {device.ip ? (
            <>
              <CheckedField label="Address" value={device.ip} check={(ip) => hostProblem(ip, mask)} onCommit={(ip) => onPatch({ ip })} />
              {maskField}
              <CheckedField label="Gateway" value={device.gateway ?? ""} check={(ip) => (ip ? hostProblem(ip, mask) : null)} onCommit={(gateway) => onPatch({ gateway: gateway || undefined })} />
            </>
          ) : address ? (
            <>
              <Row label="Address">{address}</Row>
              <Row label="Mask">{network.maskOf(device.id) ?? "—"}</Row>
              <Row label="Gateway">{network.gatewayOf(device.id) ?? "—"}</Row>
            </>
          ) : (
            <p className="text-amber-700 dark:text-amber-400">No address: connect it to a router that gives them out.</p>
          )}
        </>
      )}
      {device.kind === "computer" && <ServerSettings device={device} shelf={network.shelfOf(device.id)} onPatch={onPatch} />}
      {device.kind !== "switch" && <Row label="MAC">{network.macOf(device.id)}</Row>}
      {device.kind === "computer" && (
        <>
          <form
            className="flex flex-col gap-1.5 border-t pt-2"
            onSubmit={(e) => {
              e.preventDefault()
              void ping(target)
            }}
          >
            <Row label="Ping" htmlFor={`${id}-ping`}>
              <span className="flex gap-1">
                <input id={`${id}-ping`} className={FIELD} value={target} placeholder="address or name" onChange={(e) => (network.aimPing(device.id, e.target.value), redraw())} />
                <Button type="submit" variant="outline" size="xs" className={cn(CONTROL, "max-md:h-8")} disabled={!target.trim()}>
                  Send
                </Button>
              </span>
            </Row>
            {others.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {others.map((o) => (
                  <Button key={o.id} type="button" variant="outline" size="xs" className="h-5 max-w-full px-1.5 text-[0.6875rem] font-normal max-md:h-7" onClick={() => void ping(o.ip)}>
                    <span className="truncate">{o.name}</span>
                  </Button>
                ))}
              </div>
            )}
            {(sending || (result && busy)) && <p role="status" className="text-muted-foreground">Sending…</p>}
            {result && !busy && (
              <p role="status" className={result.ok ? "text-emerald-700 dark:text-emerald-400" : "text-destructive"}>
                {result.text}
              </p>
            )}
          </form>
          <div className="grid grid-cols-2 gap-1">
            <Button variant="outline" size="xs" className={cn(CONTROL, "max-md:h-8")} onClick={onBrowse}>
              <GlobeIcon /> Browser
            </Button>
            <Button variant="outline" size="xs" className={cn(CONTROL, "max-md:h-8")} onClick={onTerminal}>
              <SquareTerminalIcon /> Terminal
            </Button>
          </div>
        </>
      )}
      {device.kind !== "computer" && <PortList device={device} doc={doc} boards={boards} />}
    </>
  )
}

function ApplianceSettings({ device, thing, status, running, onPatch }: { device: NetDevice; thing: Appliance | null | undefined; status: string; running: boolean; onPatch: (patch: Partial<NetDevice>) => void }) {
  const id = React.useId()
  const dataset = datasetOf(device)
  const found = parseDataset(dataset)
  return (
    <>
      <Row label="Name" htmlFor={`${id}-name`}>
        <input id={`${id}-name`} className={FIELD} value={device.name} maxLength={32} onChange={(e) => onPatch({ name: e.target.value })} />
      </Row>
      <Row label="State">{status}</Row>
      {thing?.kind === "button" && (
        <Button size="xs" variant="outline" className={cn(CONTROL, "max-md:h-8")} disabled={!running || thing.state !== "child"} onClick={() => thing.press()}>
          Press
        </Button>
      )}
      <CheckedField label="Dataset" value={dataset} hint={found ? `Thread network “${found.name || "no name"}”. A board prints its own with dataset active -x.` : undefined} check={(text) => (parseDataset(text) ? null : "Paste what dataset active -x prints: hex digits with the channel, the network and its key.")} onCommit={(text) => onPatch({ dataset: text.replace(/\s/g, "").toLowerCase() })} />
      {running && thing?.state === "child" && <Row label="Address"><span className="break-all">{ipv6Text(thing.address)}</span></Row>}
      <p className="text-muted-foreground">{device.kind === "bulb" ? "Its CoAP resource light takes 1 and 0." : "A press writes 1, then 0, to light of every device."}</p>
    </>
  )
}
const ipv6Text = (address: Uint8Array) => Array.from({ length: 8 }, (_, n) => ((address[2 * n] << 8) | address[2 * n + 1]).toString(16)).join(":")

const formatDbm = (dbm: number) => `${String(dbm).replace("-", "−")} dBm`

function Row({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  const Label = htmlFor ? "label" : "span"
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-2">
      <Label htmlFor={htmlFor} className="truncate text-muted-foreground">{label}</Label>
      <span className="min-w-0 tabular-nums">{children}</span>
    </div>
  )
}

function Choice<T extends string>({ label, value, items, onChange }: { label: string; value: T; items: { value: T; label: string; note?: string }[]; onChange: (value: T) => void }) {
  const note = items.find((i) => i.value === value)?.note
  return (
    <div className="flex flex-col gap-1">
      <Row label={label}>
        <Select value={value} items={items} onValueChange={(v) => v !== null && onChange(v as T)}>
          <SelectTrigger size="sm" className="h-6 w-full text-[0.6875rem] max-md:h-8" aria-label={label}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {items.map((i) => (
              <SelectItem key={i.value} value={i.value} className="text-xs">
                {i.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Row>
      {note && <p className="pl-20 text-muted-foreground">{note}</p>}
    </div>
  )
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  const id = React.useId()
  return (
    <div className="flex h-6 items-center justify-between gap-2">
      <label htmlFor={id}>{label}</label>
      <Switch id={id} size="sm" checked={checked} onCheckedChange={onChange} />
    </div>
  )
}

const hex16 = (v: number) => `0x${v.toString(16).padStart(4, "0")}`

function PanInfo({ pan, id, nameOf }: { pan: PanView; id: string; nameOf: (id: string) => string }) {
  const node = pan.nodes.get(id)
  if (!node) return null
  const thread = pan.threadRole(id)
  return (
    <>
      <Row label="802.15.4">channel {node.channel}, network {hex16(node.pan)}</Row>
      {thread && <Row label="Thread">{thread.role === "joining" ? "joining a network" : thread.role === "child" && thread.parent ? `child of ${nameOf(thread.parent)}` : thread.role}</Row>}
      {node.short < 0xfffe && <Row label="Address">{hex16(node.short)}</Row>}
      {pan.neighbours(id).map(({ board, reached }) => (
        <Row key={board} label={reached ? "Reaches" : "No answer"}>{nameOf(board)}</Row>
      ))}
    </>
  )
}
function BoardInfo(props: React.ComponentProps<typeof WirelessInfo>) {
  const { board, bluetooth, pan, nameOf } = props
  const found = bluetooth?.found.get(board.id)
  const phase = bluetooth?.phones.get(board.id)?.phase
  return (
    <>
      {(found || (phase && phase !== "closed")) && <Row label="Bluetooth">{found ? `seen as “${found.name ?? "no name"}”` : phase === "connecting" ? "the phone is connecting" : "connected to the phone"}</Row>}
      {pan && <PanInfo pan={pan} id={board.id} nameOf={nameOf} />}
      <WirelessInfo {...props} />
    </>
  )
}

function WirelessInfo({ bluetooth, pan, board, doc, network, running, onUpdate, onOpen, onPhone, onProblem, nameOf }: { bluetooth: Bluetooth | null; pan: PanView | null; onUpdate?: Update; onPhone: (address: string) => void; nameOf: (id: string) => string; onProblem: () => void; board: NetBoard; doc: NetDoc; network: Network; running: boolean; onOpen?: (address: string) => void }) {
  if (board.wired) return <WiredInfo board={board} doc={doc} network={network} onOpen={onOpen} nameOf={nameOf} />
  const ip = network.boardOf(board.id)?.ip
  const joined = network.boardOf(board.id)
  const signal = network.signalOf(board.id)
  const router = doc.devices.find((d) => d.kind === "router" && (joined ? d.id === joined.ap : d.wifi !== false))
  if (joined)
    return (
      <>
        <Row label="Wi-Fi">{router ? `${ssidOf(router)}, ${SECURITY.find((s) => s.value === (securityOf(router) ?? "open"))!.label}` : "—"}</Row>
        {signal !== null && <Row label="Signal">{formatDbm(signal)}, {quality(signal)}</Row>}
        <Row label="Address">{joined.ip ?? "none yet"}</Row>
        {network.nameOf(board.id) && <Row label="Name">{network.nameOf(board.id)}</Row>}
        <Row label="MAC">{joined.mac}</Row>
        {ip && onOpen && (
          <Button variant="outline" size="xs" className={cn(CONTROL, "max-md:h-8")} onClick={() => onOpen(ip)}>
            <GlobeIcon /> Open its page
          </Button>
        )}
        {ip && onUpdate && board.flash && <BoardUpdate key={board.id} flash={board.flash} update={onUpdate} />}
      </>
    )
  const spot = network.hotspotOf(board.id)
  const host = network.memberOf(board.id)
  if (spot)
    return (
      <>
        <Row label={spot.mesh ? "Mesh" : "Its Wi-Fi"}>{spot.ssid}{spot.secured ? ", with a password" : ", open"}</Row>
        {host && <Row label="Joined">{nameOf(host)}</Row>}
        {spot.expectsPhone && <Row label="Address">{spot.ip ?? "—"}</Row>}
        {spot.expectsPhone && <Row label="Phone">{spot.phone ?? "joining"}</Row>}
        {spot.ip && (
          <Button variant="outline" size="xs" className={cn(CONTROL, "max-md:h-8")} onClick={() => onPhone(spot.ip!)}>
            <GlobeIcon /> Open its page
          </Button>
        )}
      </>
    )
  if (host)
    return (
      <>
        <p className="text-muted-foreground">On the Wi-Fi of {nameOf(host)}.</p>
        {signal !== null && <Row label="Signal">{formatDbm(signal)}, {quality(signal)}</Row>}
      </>
    )
  const wanted = running ? network.wantedBy(board.id) : null
  if (wanted)
    return (
      <>
        <p className="text-amber-700 dark:text-amber-400">{wifiProblem(board, wanted).title}.</p>
        <Button size="xs" className={cn(CONTROL, "max-md:h-8")} onClick={onProblem}>
          Show in Problems
        </Button>
      </>
    )
  if (bluetooth?.found.has(board.id) || bluetooth?.phones.has(board.id) || pan?.nodes.has(board.id)) return null
  if (running && network.talksNow(board.id)) return <p className="text-muted-foreground">Talks to other boards over ESP-NOW, without a router.</p>
  if (!router) return <p className="text-muted-foreground">No router has Wi-Fi on.</p>
  return (
    <p className="text-muted-foreground">
      {running ? "Not on Wi-Fi. The sketch has to call " : "Not running. To join, its sketch calls "}
      <code className="font-mono text-foreground">WiFi.begin("{ssidOf(router)}"{router.password && ", password"})</code>.
    </p>
  )
}

function WiredInfo({ board, doc, network, onOpen, nameOf }: { board: NetBoard; doc: NetDoc; network: Network; onOpen?: (address: string) => void; nameOf: (id: string) => string }) {
  const end = nodeOf(board)
  const cable = cableAt(doc, end, 1)
  if (!cable) return <p className="text-muted-foreground">No cable. Drag from its port to a router, a switch or another board.</p>
  const wired = network.wiredOf(board.id)
  const name = network.nameOf(board.id)
  const ip = wired?.ip
  return (
    <>
      <Row label="Cable to">{nameOf(cable.a === end ? cable.b : cable.a)}</Row>
      <Row label="Address">{ip ?? "none yet"}</Row>
      {name && <Row label="Name">{name}</Row>}
      {wired?.mac && <Row label="MAC">{wired.mac}</Row>}
      {ip && onOpen && (
        <Button variant="outline" size="xs" className={cn(CONTROL, "max-md:h-8")} onClick={() => onOpen(ip)}>
          <GlobeIcon /> Open its page
        </Button>
      )}
    </>
  )
}

const distanceProblem = (text: string) => (/^\d+(\.\d+)?$/.test(text) && Number(text) >= 1 && Number(text) <= MAX_DISTANCE ? null : `1 to ${MAX_DISTANCE} metres.`)

function Distances({ pan, from, others, doc, onChange }: { pan: PanView | null; from: string; others: { id: string; name: string; ref?: string }[]; doc: NetDoc; onChange: (fn: (net: NetDoc) => NetDoc) => void }) {
  if (!others.length) return null
  return (
    <div className="flex flex-col gap-1.5 border-t pt-2">
      <p className="text-muted-foreground">Metres to the others</p>
      {others.map((other) => {
        const metres = distanceBetween(doc, from, other.id)
        const pair = pan?.pairAt(from, other.id, metres)
        const level = pair?.level ?? boardLevel(metres)
        return <CheckedField key={`${from}:${other.id}`} label={other.ref ?? other.name} value={String(metres)} hint={(pair ? pair.far : outOfReach(metres)) ? "Too far: they do not hear each other." : `${formatDbm(level)}, ${quality(level)} signal.`} check={distanceProblem} onCommit={(text) => onChange((net) => placedApart(net, from, other.id, Number(text)))} />
      })}
    </div>
  )
}

function PhoneDistances({ bluetooth, boards, doc, onChange }: { bluetooth: Bluetooth; boards: NetBoard[]; doc: NetDoc; onChange: (fn: (net: NetDoc) => NetDoc) => void }) {
  const met = boards.filter((b) => bluetooth.met(b.id))
  if (!met.length) return null
  return (
    <div className="flex flex-col gap-1.5 border-t pt-2">
      <p className="text-muted-foreground">Metres from the phone</p>
      {met.map((board) => {
        const level = bluetooth.found.get(board.id)?.level
        const held = bluetooth.phones.has(board.id)
        const hint = level !== undefined ? `${formatDbm(level)}, ${quality(level)} signal.` : held ? undefined : "The phone does not hear it."
        return <CheckedField key={board.id} label={board.ref ?? board.name} value={String(distanceBetween(doc, board.id, BLUETOOTH_PHONE))} hint={hint} check={distanceProblem} onCommit={(text) => onChange((net) => placedApart(net, board.id, BLUETOOTH_PHONE, Number(text)))} />
      })}
    </div>
  )
}

function PortList({ device, doc, boards }: { device: NetDevice; doc: NetDoc; boards: NetBoard[] }) {
  return (
    <ul className="flex flex-col gap-1 border-t pt-2">
      {Array.from({ length: PORTS[device.kind] }, (_, i) => i + 1).map((port) => {
        const cable = cableAt(doc, device.id, port)
        const end = cable && (cable.a === device.id ? cable.b : cable.a)
        const other = doc.devices.find((d) => d.id === end) ?? boards.find((b) => nodeOf(b) === end)
        return (
          <li key={port}>
            <Row label={`Port ${port}`}>
              <span className={cn("block truncate", !other && "text-muted-foreground")}>{other?.name ?? "free"}</span>
            </Row>
          </li>
        )
      })}
    </ul>
  )
}

function CheckedField({ label, value, check, onCommit, hint }: { label: string; value: string; check: (text: string) => string | null; onCommit: (text: string) => void; hint?: string }) {
  const [draft, setDraft] = React.useState<string | null>(null)
  const id = React.useId()
  const problem = draft === null ? null : check(draft.trim())
  const commit = () => {
    if (draft === null || problem) return
    if (draft.trim() !== value) onCommit(draft.trim())
    setDraft(null)
  }
  return (
    <div className="flex flex-col gap-1">
      <Row label={label} htmlFor={id}>
        <input id={id} className={FIELD} value={draft ?? value} aria-invalid={!!problem} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
      </Row>
      {(problem ?? hint) && <p className={cn("pl-20", problem ? "text-destructive" : "text-muted-foreground")}>{problem ?? hint}</p>}
    </div>
  )
}
