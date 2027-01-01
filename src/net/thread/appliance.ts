import { AIR_PROP, OBJECT_PROP } from "../air-props"
import { RadioSeat } from "../radio"
import { COAP_PORT, CODE, makeCoap, parseCoap, TYPE } from "./coap"
import { parseDataset } from "./dataset"
import { isMulticast } from "./lowpan"
import { ALL_NODES, ThreadNode, type Datagram, type NodeState } from "./node"

export type ApplianceKind = "bulb" | "button"
/** One appliance as the network map keeps it. */
export type ApplianceSpec = { id: string; kind: ApplianceKind; dataset: string }

export const LIGHT = "light"
const DIRECTORY = ".well-known/core"
const LINKS = `</${LIGHT}>`
const TICK_MS = 100
const LOCAL_MAKER = 0x1a
const NOTHING = new Uint8Array()
const text = (v: string) => new TextEncoder().encode(v)

/** The same radio address for the same appliance every time. */
function addressOf(id: string) {
  let h = 0x811c9dc5
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193)
  return Uint8Array.of(LOCAL_MAKER, 0, 0, 0, h >>> 24, h >>> 16, h >>> 8, h)
}

/** A ready-made Thread bulb or button. The bulb keeps a CoAP resource `light`, the button writes it to every node. */
export class Appliance {
  readonly kind: ApplianceKind
  on = false
  onChange: () => void = () => {}
  private readonly node: ThreadNode
  private readonly seat = new RadioSeat()
  private message = Math.floor(Math.random() * 0x10000)

  constructor({ id, kind }: ApplianceSpec, node: ThreadNode, air: string) {
    this.kind = kind
    this.node = node
    node.onChange = () => this.onChange()
    node.onDatagram = (d) => this.take(d)
    this.seat.take({ [AIR_PROP]: air, [OBJECT_PROP]: id }, { pan: node })
  }
  get state(): NodeState {
    return this.node.state
  }
  get lost() {
    return this.node.lost
  }
  get address() {
    return this.node.address
  }
  tick(ms: number) {
    this.node.tick(ms)
  }
  close() {
    this.seat.leave()
  }
  /** A press of the button: it turns every bulb of the network on, the next one off. */
  press() {
    if (this.kind !== "button" || this.node.state !== "child") return
    this.on = !this.on
    this.node.send(ALL_NODES, COAP_PORT, makeCoap({ type: TYPE.NON, code: CODE.PUT, id: this.message++ & 0xffff, token: NOTHING, path: LIGHT, payload: text(this.on ? "1" : "0") }))
    this.onChange()
  }
  private take({ from, to, port, fromPort, data }: Datagram) {
    const asked = port === COAP_PORT ? parseCoap(data) : null
    if (!asked || asked.type > TYPE.NON || !asked.code || asked.code >= 32) return
    const [code, payload] = this.answer(asked.code, asked.path, new TextDecoder().decode(asked.payload).trim())
    if (isMulticast(to) && (code !== CODE.CONTENT || asked.type === TYPE.CON)) return
    const confirmed = asked.type === TYPE.CON
    this.node.send(from, fromPort, makeCoap({ type: confirmed ? TYPE.ACK : TYPE.NON, code, id: confirmed ? asked.id : this.message++ & 0xffff, token: asked.token, path: "", payload: text(payload) }), COAP_PORT)
  }
  private answer(code: number, path: string, said: string): [code: number, payload: string] {
    if (path === DIRECTORY && this.kind === "bulb") return code === CODE.GET ? [CODE.CONTENT, LINKS] : [CODE.NOT_ALLOWED, ""]
    if (path !== LIGHT || this.kind !== "bulb") return [CODE.NOT_FOUND, ""]
    if (code === CODE.GET) return [CODE.CONTENT, this.on ? "1" : "0"]
    if (code !== CODE.PUT && code !== CODE.POST) return [CODE.NOT_ALLOWED, ""]
    if (said !== "0" && said !== "1") return [CODE.BAD_REQUEST, ""]
    this.on = said === "1"
    this.onChange()
    return [CODE.CHANGED, ""]
  }
}

/** The Thread appliances of one page. */
export class Appliances {
  onChange: () => void = () => {}
  private readonly air: string
  private readonly live = new Map<string, { key: string; appliance: Appliance }>()
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false
  private ms = 0
  private seen = 0

  constructor(air: string) {
    this.air = air
  }
  get(id: string): Appliance | null {
    return this.live.get(id)?.appliance ?? null
  }
  apply(specs: ApplianceSpec[]) {
    const wanted = new Map(specs.map((s) => [s.id, s]))
    for (const [id, { key, appliance }] of this.live)
      if (key !== wanted.get(id)?.dataset) {
        appliance.close()
        this.live.delete(id)
      }
    for (const spec of specs) if (!this.live.has(spec.id)) this.start(spec)
    this.wind()
  }
  /** The appliances live while the bench runs: a paused board would seem lost to them. */
  run(on: boolean) {
    this.running = on
    this.wind()
  }
  close() {
    this.apply([])
  }
  private start(spec: ApplianceSpec) {
    const dataset = parseDataset(spec.dataset)
    if (!dataset) return
    const node = new ThreadNode(dataset, { long: addressOf(spec.id), counter: Math.floor(Date.now() / 1000) >>> 0, random: Math.random })
    const appliance = new Appliance(spec, node, this.air)
    appliance.onChange = () => this.onChange()
    this.live.set(spec.id, { key: spec.dataset, appliance })
  }
  private wind() {
    if (this.running && this.live.size) {
      if (!this.timer) this.seen = performance.now()
      this.timer ??= setInterval(() => this.tick(), TICK_MS)
    } else if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }
  private tick() {
    const now = performance.now()
    this.ms += now - this.seen
    this.seen = now
    for (const { appliance } of this.live.values()) appliance.tick(this.ms)
  }
}
