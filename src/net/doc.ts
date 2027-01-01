import { formatIp, parseIp } from "./packet"
import { bandOf, GENERATIONS, generationOf, has24, type Band, type Generation } from "./generations"
import { cleanName } from "./shelf"
import { BOARD_DISTANCE, DEFAULT_DISTANCE, INTERFERENCE, MAX_DISTANCE, outOfReach, type Interference } from "./signal"
import { DEFAULT_DATASET, parseDataset } from "./thread/dataset"
import type { ApplianceKind, ApplianceSpec } from "./thread/appliance"
import { isSecurity, wepKey, type Security } from "./security"

export type NetKind = "router" | "switch" | "computer" | ApplianceKind
export type NetDevice = { id: string; kind: NetKind; name: string; x: number; y: number; ip?: string; mask?: string; gateway?: string; dhcp?: boolean; mqtt?: boolean; poolStart?: string; poolSize?: number; wifi?: boolean; ssid?: string; password?: string; security?: Security; band?: Band; generation?: Generation; channel?: number; distance?: number; interference?: Interference; server?: boolean; dataset?: string; files?: NetFile[] }
export type NetFile = { name: string; data: string }
export type NetCable = { id: string; a: string; aPort: number; b: string; bPort: number }
export type NewCable = Omit<NetCable, "aPort" | "bPort"> & { aPort?: number; bPort?: number }
export type Apart = { a: string; b: string; distance: number }
export type NetDoc = { devices: NetDevice[]; cables: NetCable[]; apart?: Apart[] }

export const NET_LABELS: Record<NetKind, string> = { router: "Router", switch: "Switch", computer: "Computer", bulb: "Bulb", button: "Button" }
export const MAX_DEVICES = 64
export const MAX_FILES = 32
const MAX_APART = 1000
export const MAX_FILE_BYTES = 4 * 1024 * 1024
export const PORTS: Record<NetKind, number> = { router: 4, switch: 8, computer: 1, bulb: 0, button: 0 }
export const DEVICE_WIDTH = 144
export const DEVICE_HEIGHT = 56
const MAX_NAME = 32
const MAX_POSITION = 8000

export const DEFAULT_NETWORK: NetDoc = {
  devices: [
    { id: "router", kind: "router", name: "Router 1", x: 200, y: 32, ip: "192.168.1.1", dhcp: true },
    { id: "computer-1", kind: "computer", name: "Computer 1", x: 200, y: 144 },
  ],
  cables: [
    { id: "cable-1", a: "router", aPort: 1, b: "computer-1", bPort: 1 },
  ],
}

const SPOT_GAP = 24
const SPOT_STEP = 24
const SPOT_REACH = 48
export function freeSpot(taken: readonly { x: number; y: number }[], x: number, y: number): { x: number; y: number } {
  const free = (at: { x: number; y: number }) => taken.every((t) => Math.abs(t.x - at.x) >= DEVICE_WIDTH + SPOT_GAP || Math.abs(t.y - at.y) >= DEVICE_HEIGHT + SPOT_GAP)
  let best = { x, y }
  let nearest = Infinity
  for (let i = -SPOT_REACH; i <= SPOT_REACH; i++)
    for (let j = -SPOT_REACH; j <= SPOT_REACH; j++) {
      const far = i * i + j * j
      const at = { x: x + i * SPOT_STEP, y: y + j * SPOT_STEP }
      if (far < nearest && free(at)) {
        best = at
        nearest = far
      }
    }
  return best
}

/** A board's end of a cable: the boards are on the field, so the network only names them. */
const BOARD_END = "board:"
export const boardEnd = (board: string) => BOARD_END + board
export const boardAt = (end: string): string | null => (end.startsWith(BOARD_END) && end.length > BOARD_END.length ? end.slice(BOARD_END.length) : null)
export const BOARD_PORTS = 1
const portsOf = (net: NetDoc, end: string) => {
  const device = net.devices.find((d) => d.id === end)
  return device ? PORTS[device.kind] : boardAt(end) ? BOARD_PORTS : null
}
/** The boards with an Ethernet cable in. */
export const cabledBoards = (net: Pick<NetDoc, "cables">): string[] => net.cables.flatMap((c) => [c.a, c.b]).flatMap((end) => boardAt(end) ?? [])
/** Without the cables of boards that are no longer on the field: their other ends are free again. */
export function onField(net: NetDoc, boards: ReadonlySet<string>): NetDoc {
  const present = (end: string) => {
    const board = boardAt(end)
    return board === null || boards.has(board)
  }
  const cables = net.cables.filter((c) => present(c.a) && present(c.b))
  return cables.length === net.cables.length ? net : { ...net, cables }
}

export const cableAt = (net: NetDoc, id: string, port: number) => net.cables.find((c) => (c.a === id && c.aPort === port) || (c.b === id && c.bPort === port))
export function freePort(net: NetDoc, id: string, wanted?: number): number | null {
  const count = portsOf(net, id)
  if (count === null) return null
  if (wanted !== undefined && Number.isInteger(wanted) && wanted >= 1 && wanted <= count && !cableAt(net, id, wanted)) return wanted
  for (let port = 1; port <= count; port++) if (!cableAt(net, id, port)) return port
  return null
}

export function cableRefusal(net: NetDoc, a: string, b: string): string | null {
  if (portsOf(net, a) === null || portsOf(net, b) === null || a === b) return "Pick two different devices."
  const nameOf = (end: string) => net.devices.find((d) => d.id === end)?.name ?? "The board"
  for (const end of [a, b]) if (freePort(net, end) === null) return `${nameOf(end)} has no free port.`
  if (reachable(net, a).has(b)) return `${nameOf(a)} and ${nameOf(b)} are already connected. A second path would make a loop.`
  return null
}
export function reachable(net: NetDoc, from: string): Set<string> {
  const seen = new Set([from])
  for (const id of seen)
    for (const c of net.cables) {
      if (c.a === id) seen.add(c.b)
      if (c.b === id) seen.add(c.a)
    }
  return seen
}

export const isAppliance = (d: Pick<NetDevice, "kind">): d is { kind: ApplianceKind } => d.kind === "bulb" || d.kind === "button"
export const datasetOf = (d: Pick<NetDevice, "dataset">) => d.dataset ?? DEFAULT_DATASET
/** The Thread bulbs and buttons of the network. */
export const appliancesOf = (net: Pick<NetDoc, "devices">): ApplianceSpec[] => net.devices.flatMap((d) => (isAppliance(d) ? [{ id: d.id, kind: d.kind, dataset: datasetOf(d) }] : []))

export const withDevice = (net: NetDoc, device: NetDevice): NetDoc => ({ ...net, devices: [...net.devices, device] })
export function withCable(net: NetDoc, { id, a, b, aPort, bPort }: NewCable): NetDoc {
  if (cableRefusal(net, a, b)) return net
  return { ...net, cables: [...net.cables, { id, a, aPort: freePort(net, a, aPort)!, b, bPort: freePort(net, b, bPort)! }] }
}
export function plugged(net: NetDoc, id: string, a: string, aPort: number, b: string, bPort?: number): { net: NetDoc; refusal: string | null } {
  const held = cableAt(net, a, aPort)
  const base = held ? without(net, held.id) : net
  const from = !held ? { id: a, port: aPort } : held.a === a && held.aPort === aPort ? { id: held.b, port: held.bPort } : { id: held.a, port: held.aPort }
  if (from.id === b) return { net, refusal: null }
  const refusal = cableRefusal(base, from.id, b)
  return refusal ? { net, refusal } : { net: withCable(base, { id: held?.id ?? id, a: from.id, aPort: from.port, b, bPort }), refusal: null }
}
export const changed = (net: NetDoc, id: string, patch: Partial<NetDevice>): NetDoc => ({ ...net, devices: net.devices.map((d) => (d.id === id ? { ...d, ...patch } : d)) })
export const without = (net: NetDoc, id: string): NetDoc => ({
  ...net,
  devices: net.devices.filter((d) => d.id !== id),
  cables: net.cables.filter((c) => c.id !== id && c.a !== id && c.b !== id),
  ...(net.apart?.some((p) => p.a === id || p.b === id) && { apart: net.apart.filter((p) => p.a !== id && p.b !== id) }),
})

const isPair = (p: Apart, a: string, b: string) => (p.a === a && p.b === b) || (p.a === b && p.b === a)
export const distanceBetween = (net: Pick<NetDoc, "apart">, a: string, b: string) => net.apart?.find((p) => isPair(p, a, b))?.distance ?? BOARD_DISTANCE
export function placedApart(net: NetDoc, a: string, b: string, distance = BOARD_DISTANCE): NetDoc {
  const { apart = [], ...rest } = net
  const kept = apart.filter((p) => !isPair(p, a, b))
  const next = distance === BOARD_DISTANCE ? kept : [...kept, { a, b, distance }]
  return next.length ? { ...rest, apart: next } : rest
}

export function newDevice(net: NetDoc, kind: NetKind, id: string, x: number, y: number): NetDevice {
  const names = new Set(net.devices.map((d) => d.name))
  let n = 1
  while (names.has(`${NET_LABELS[kind]} ${n}`)) n++
  const device: NetDevice = { id, kind, name: `${NET_LABELS[kind]} ${n}`, x, y }
  if (kind !== "router") return device
  const taken = new Set(net.devices.map((d) => d.ip?.split(".").slice(0, 3).join(".")))
  let third = 1
  while (taken.has(`192.168.${third}`)) third++
  return { ...device, ip: `192.168.${third}.1`, dhcp: true, ...(n > 1 && { ssid: `${DEFAULT_SSID}-${n}` }) }
}

export const hostName = (d: Pick<NetDevice, "name">) => d.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")

export const isHostIp = (text: string) => {
  const ip = parseIp(text)
  return ip !== null && ip >>> 24 > 0 && ip >>> 24 !== 127 && ip >>> 24 < 224
}

export const DEFAULT_MASK = "255.255.255.0"
export const MAX_POOL = 1000
export function parseMask(text: string): number | null {
  const prefix = /^\/?(\d{1,2})$/.exec(text.trim())
  const mask = prefix ? (Number(prefix[1]) ? (0xffffffff << (32 - Number(prefix[1]))) >>> 0 : 0) : parseIp(text)
  if (mask === null || (prefix && Number(prefix[1]) > 32)) return null
  const hosts = ~mask >>> 0
  return hosts & (hosts + 1) || hosts < 3 || mask >>> 24 === 0 ? null : mask
}
export const maskOf = (d: Pick<NetDevice, "mask">) => parseMask(d.mask ?? DEFAULT_MASK) ?? parseMask(DEFAULT_MASK)!

export function hostProblem(text: string, mask: number): string | null {
  const ip = parseIp(text)
  if (ip === null || !isHostIp(text)) return "Type an address such as 192.168.1.10."
  const host = (ip & ~mask) >>> 0
  if (host === 0) return `${text} names the whole network with this mask.`
  if (host === ~mask >>> 0) return `${text} is the broadcast address with this mask.`
  return null
}
export const sameNetwork = (a: number, b: number, mask: number) => ((a ^ b) & mask) === 0

export function poolOf(d: NetDevice): { start: number; size: number } {
  const mask = maskOf(d)
  const network = (parseIp(d.ip ?? "") ?? 0) & mask
  const last = ((network | ~mask) >>> 0) - 1
  const wanted = d.poolStart && !hostProblem(d.poolStart, mask) ? parseIp(d.poolStart)! : null
  const start = wanted !== null && sameNetwork(wanted, network, mask) ? wanted : (network >>> 0) + (~mask >>> 0 > 200 ? 100 : 1)
  return { start, size: Math.min(d.poolSize ?? 100, last - start + 1) }
}
export function poolProblem(d: NetDevice, start: string): string | null {
  const mask = maskOf(d)
  return hostProblem(start, mask) ?? (sameNetwork(parseIp(start)!, parseIp(d.ip ?? "") ?? 0, mask) ? null : `Pick an address in the router's network, such as ${formatIp(poolOf({ ...d, poolStart: undefined }).start)}.`)
}

export const DEFAULT_SSID = "emul"
const MAX_SSID_BYTES = 32
export const ssidOf = (d: NetDevice) => d.ssid ?? DEFAULT_SSID
export const ssidProblem = (text: string) => {
  const size = new TextEncoder().encode(text).length
  return size >= 1 && size <= MAX_SSID_BYTES ? null : `1 to ${MAX_SSID_BYTES} characters.`
}

export const securityOf = (d: Pick<NetDevice, "password" | "security">): Security | null => (d.password ? (d.security ?? "wpa2") : null)
export function passwordProblem(text: string, security: Security): string | null {
  if (security === "wep") return wepKey(text) ? null : "WEP takes 5 or 13 characters, or 10 or 26 hex digits."
  return /^[\x20-\x7e]{8,63}$/.test(text) ? null : "8 to 63 Latin letters, digits or signs."
}
export const DEFAULT_CHANNEL = 6
export const CHANNELS = Array.from({ length: 13 }, (_, i) => i + 1)
export const on24 = (d: NetDevice) => d.kind === "router" && d.wifi !== false && has24(bandOf(d))

export type WantedNetwork = { ssid: string; password: string; wpa3?: boolean }
export type Obstacle = "missing" | "password" | "band" | "wpa3" | "far"
export type Wanted = WantedNetwork & { router: string | null; board?: string; why: Obstacle }
export function mismatch(net: NetDoc, { ssid, password, wpa3 }: WantedNetwork): Wanted | null {
  const named = net.devices.filter((d) => d.kind === "router" && d.wifi !== false && ssidOf(d) === ssid)
  const obstacle = (r: NetDevice): Obstacle | null => (!on24(r) ? "band" : securityOf(r) === "wpa3" && !wpa3 ? "wpa3" : (r.password ?? "") !== password ? "password" : outOfReach(r.distance) ? "far" : null)
  const first = named.at(0)
  if (!first) return { ssid, password, wpa3, router: null, why: "missing" }
  if (named.some((r) => !obstacle(r))) return null
  return { ssid, password, wpa3, router: first.id, why: obstacle(first)! }
}
const fitting = (password: string, now: Security | undefined, wpa3?: boolean): Security | undefined => {
  if (!password) return undefined
  if (passwordProblem(password, "wpa2")) return "wep"
  return now === "wep" || !now ? "wpa2" : now === "wpa3" && !wpa3 ? "wpa2-wpa3" : now
}
export function provided(net: NetDoc, { ssid, password, wpa3 }: WantedNetwork, busy: ReadonlySet<string>, id: string): NetDoc {
  const found = mismatch(net, { ssid, password, wpa3 })
  if (!found) return net
  const wifiFor = (r?: NetDevice) => ({ ssid, password: password || undefined, security: fitting(password, r?.security, wpa3), wifi: undefined, ...(r && outOfReach(r.distance) && { distance: undefined }), ...(r && !on24(r) && (generationOf(r.generation).bands.includes("both") ? { band: "both" as const } : { band: undefined, generation: undefined })) })
  if (found.router) return changed(net, found.router, wifiFor(net.devices.find((d) => d.id === found.router)))
  const routers = net.devices.filter((d) => d.kind === "router")
  const idle = routers.find((r) => !busy.has(r.id))
  if (idle) return changed(net, idle.id, wifiFor(idle))
  const main = routers.find((r) => freePort(net, r.id) !== null)
  const spot = freeSpot(net.devices, (main?.x ?? 0) + DEVICE_WIDTH + SPOT_GAP, main?.y ?? 0)
  const device = { ...newDevice(net, "router", id, spot.x, spot.y), ...wifiFor() }
  if (!main) return withDevice(net, device)
  const taken = new Set(net.devices.map((d) => d.ip))
  const base = parseIp(main.ip!)! & maskOf(main)
  let host = 2
  while (taken.has(formatIp((base | host) >>> 0))) host++
  return withCable(withDevice(net, { ...device, ip: formatIp((base | host) >>> 0), mask: main.mask, dhcp: false }), { id: `${id}-uplink`, a: main.id, b: id })
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
const isKind = (v: unknown): v is NetKind => typeof v === "string" && Object.hasOwn(NET_LABELS, v)
const place = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.min(MAX_POSITION, Math.max(-MAX_POSITION, Math.round(v))) : 0)
const portOf = (v: unknown) => (typeof v === "number" ? v : undefined)
const address = (v: unknown) => (typeof v === "string" && isHostIp(v) ? v : undefined)

function filesOf(value: unknown): NetFile[] {
  const names = new Set<string>()
  return (Array.isArray(value) ? value : []).flatMap((f): NetFile[] => {
    if (!isRecord(f) || typeof f.name !== "string" || typeof f.data !== "string" || names.size >= MAX_FILES) return []
    const name = cleanName(f.name)
    if (!name || names.has(name) || f.data.length > Math.ceil(MAX_FILE_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(f.data) || f.data.length % 4) return []
    names.add(name)
    return [{ name, data: f.data }]
  })
}
function radioOf(d: Record<string, unknown>): Partial<NetDevice> {
  const security = isSecurity(d.security) ? d.security : "wpa2"
  const secret = typeof d.password === "string" && d.password && !passwordProblem(d.password, security)
  return {
    ...(secret && { password: d.password as string, security }),
    ...(GENERATIONS.some((g) => g.value === d.generation) && { generation: d.generation as Generation }),
    ...(GENERATIONS.some((g) => g.bands.includes(d.band as Band)) && { band: d.band as Band }),
    ...(CHANNELS.includes(d.channel as number) && d.channel !== DEFAULT_CHANNEL && { channel: d.channel as number }),
    ...(isDistance(d.distance) && d.distance !== DEFAULT_DISTANCE && { distance: d.distance }),
    ...(d.interference !== "none" && INTERFERENCE.some((i) => i.value === d.interference) && { interference: d.interference as Interference }),
  }
}
const isDistance = (v: unknown): v is number => typeof v === "number" && v >= 1 && v <= MAX_DISTANCE
function apartOf(value: unknown): Apart[] {
  let net: NetDoc = { devices: [], cables: [] }
  for (const p of (Array.isArray(value) ? value : []).slice(0, MAX_APART)) if (isRecord(p) && typeof p.a === "string" && typeof p.b === "string" && p.a !== p.b && isDistance(p.distance)) net = placedApart(net, p.a, p.b, p.distance)
  return net.apart ?? []
}
export function checkedNetwork(value: unknown): NetDoc | undefined {
  if (!isRecord(value) || !Array.isArray(value.devices)) return undefined
  const ids = new Set<string>()
  const devices: NetDevice[] = []
  for (const d of value.devices) {
    if (devices.length >= MAX_DEVICES) break
    if (!isRecord(d) || typeof d.id !== "string" || !d.id || ids.has(d.id) || !isKind(d.kind)) continue
    ids.add(d.id)
    const mask = PORTS[d.kind] === 0 || d.kind === "switch" ? undefined : typeof d.mask === "string" && parseMask(d.mask) !== null ? d.mask : undefined
    const given = isAppliance({ kind: d.kind }) ? undefined : address(d.ip)
    const ip = given && !hostProblem(given, maskOf({ mask })) ? given : d.kind === "router" ? "192.168.1.1" : undefined
    const gateway = isAppliance({ kind: d.kind }) ? undefined : address(d.gateway)
    const poolStart = d.kind === "router" ? address(d.poolStart) : undefined
    const poolSize = d.kind === "router" && Number.isInteger(d.poolSize) ? Math.min(MAX_POOL, Math.max(1, d.poolSize as number)) : undefined
    const name = typeof d.name === "string" && d.name.trim() ? d.name.slice(0, MAX_NAME) : NET_LABELS[d.kind]
    const files = d.kind === "computer" ? filesOf(d.files) : []
    devices.push({ ...(files.length && { files }), ...(d.kind === "computer" && d.server === false && { server: false }), ...(isAppliance({ kind: d.kind }) && typeof d.dataset === "string" && parseDataset(d.dataset) && { dataset: d.dataset }), id: d.id, kind: d.kind, name, x: place(d.x), y: place(d.y), ...(ip && { ip }), ...(mask && { mask }), ...(gateway && { gateway }), ...(poolStart && { poolStart }), ...(poolSize && { poolSize }), ...(d.kind === "router" && typeof d.ssid === "string" && !ssidProblem(d.ssid) && { ssid: d.ssid }), ...(d.kind === "router" && radioOf(d)), ...(d.kind === "router" && d.wifi === false && { wifi: false }), ...(d.kind === "router" && { dhcp: d.dhcp !== false }), ...(d.kind === "router" && d.mqtt === false && { mqtt: false }) })
  }
  const apart = apartOf(value.apart)
  let net: NetDoc = { devices, cables: [], ...(apart.length && { apart }) }
  const cables = new Set<string>()
  for (const c of Array.isArray(value.cables) ? value.cables : []) {
    if (!isRecord(c) || typeof c.id !== "string" || !c.id || cables.has(c.id) || typeof c.a !== "string" || typeof c.b !== "string") continue
    cables.add(c.id)
    net = withCable(net, { id: c.id, a: c.a, b: c.b, aPort: portOf(c.aPort), bPort: portOf(c.bPort) })
  }
  return net
}
