import type { FlipAxis } from "@/schematic/geometry"
import type { PlacedObject, Point, Rotation, Schematic } from "@/schematic/types"
import type { WireColorKey } from "@/schematic/wire-colors"
import type { SchematicCode } from "./code"
import { idsFrom, randomFrom, type Random } from "./random"
import { wiringIn } from "./topology"

export const BOARDS = ["open746i-c", "nucleo-f429zi", "stm32f4-discovery", "olimex-stm32-h405", "netduino-plus-2", "weact-blackpill-f411", "weact-blackpill-f401ce", "weact-blackpill-f401cc", "arduino-uno", "arduino-nano"]
export const BLACK_PILLS = BOARDS.filter((id) => id.startsWith("weact-blackpill"))
export const LED_BOARDS = ["led-stick-8", "led-ring-12", "led-ring-16", "led-ring-24", "led-matrix-8x8"]
export const MODULES_WITH_MOVED_PINS = ["usb-i2c-spi-ch341a", "logic-analyser-8ch", "oled-ssd1306-i2c", "oled-ssd1306-spi", "oled-ssd1306-i2c-32", "ky-040", "keypad-4x4", "jsn-sr04t", ...LED_BOARDS]
export const MODULES_WITH_A_NEW_OUTLINE = ["lcd7-f", "lx-lcbst", "lcd-1602", "lcd-1602-i2c", "usb-uart-ch340g", "usb-uart-cp2102", "usb-uart-ft232rl", "hc-sr04", "hc-sr04-slow", "hc-sr04p", "rcwl-1601", "parallax-ping", "us-100"]
export const PARTS = ["resistor", "resistor", "resistor", "led", "led", "capacitor", "ground", "ground", "supply", "pushbutton", "switch", "potentiometer", "diode", "npn", "nmos", "dc-source", "battery"]
const COLOURS: WireColorKey[] = ["red", "blue", "green", "yellow", "orange", "black", "white", "violet"]

type Turn = { rotation?: Rotation; mirror?: boolean }
type Drawn = { corners?: Point[]; mode?: "45" | "any"; color?: WireColorKey }
type Landing = { doc: Schematic; refused?: unknown }

export const isBoard = (o: Pick<PlacedObject, "def">) => BOARDS.includes(o.def)
export const hasMovedPins = (o: Pick<PlacedObject, "def">) => isBoard(o) || MODULES_WITH_MOVED_PINS.includes(o.def)

export class ReleasedEditor {
  readonly code: SchematicCode
  readonly random: Random
  readonly newId: () => string
  readonly done = new Map<string, number>()
  doc: Schematic = { objects: [], wires: [], parts: {} }
  gapBetweenBoards: number | null = null
  private readonly past: Schematic[] = []
  private readonly numbered = new Map<string, number>()

  constructor(code: SchematicCode, seed: number) {
    this.code = code
    this.random = randomFrom(seed)
    this.newId = idsFrom(randomFrom(seed ^ 0x5bd1e995))
  }

  count(operation: string) {
    this.done.set(operation, (this.done.get(operation) ?? 0) + 1)
  }

  private take(operation: string, next: () => Schematic | null): boolean {
    const doc = this.code.withLibrary(this.doc.library, next)
    if (!doc || doc === this.doc) return false
    this.past.push(this.doc)
    this.doc = doc
    this.count(operation)
    return true
  }

  private landed(operation: string, landing: () => Landing) {
    return this.take(operation, () => {
      const { doc, refused } = landing()
      return refused ? null : doc
    })
  }

  cells = (n: number) => n * this.code.GRID
  onLattice = ({ x, y }: Point): Point => ({ x: this.cells(Math.round(x / this.code.GRID)), y: this.cells(Math.round(y / this.code.GRID)) })
  wiring = () => this.code.wiringOf(new this.code.WireGraph(), this.doc)
  defOf = (o: Pick<PlacedObject, "def">) => this.code.withLibrary(this.doc.library, () => this.code.getDef(o.def))
  boxOf = (o: PlacedObject) => this.code.withLibrary(this.doc.library, () => this.code.objectRect(o, this.code.GRID))
  pinsOf = (o: PlacedObject) => this.code.withLibrary(this.doc.library, () => this.code.pinsOf([o]))

  usablePins(o: PlacedObject) {
    const unconnected = new Set(this.defOf(o)?.pins.filter((p) => p.kind === "nc").map((p) => `${o.id}:${p.id}`))
    return this.pinsOf(o).filter((p) => !unconnected.has(p.key))
  }

  anyTurn = (): Turn => ({ rotation: this.random.pick([0, 90, 180, 270] as const), mirror: this.random.chance(0.3) })
  anyBoard = () => this.random.pick(this.doc.objects.filter(isBoard))
  anyPart = () => this.random.pick(this.doc.objects)

  onSomePin(o: PlacedObject): Point {
    const pins = this.pinsOf(o)
    return pins.length ? this.random.pick(pins).at : this.near(o, 0)
  }

  near(o: PlacedObject, margin: number): Point {
    const box = this.boxOf(o)
    const reach = this.cells(margin)
    return this.onLattice({ x: box.x - reach + this.random.next() * (box.w + 2 * reach), y: box.y - reach + this.random.next() * (box.h + 2 * reach) })
  }

  made(def: string, at: Point, { rotation, mirror }: Turn = {}): PlacedObject {
    const prefix = this.defOf({ def })?.prefix
    const number = (this.numbered.get(prefix ?? "") ?? 0) + 1
    if (prefix) this.numbered.set(prefix, number)
    return { id: this.newId(), def, ...at, ...(rotation && { rotation }), ...(mirror && { mirror }), ...(prefix && { props: { ref: `${prefix}${number}` } }) }
  }

  put(o: PlacedObject, suppressSplice = this.random.chance(0.5)): PlacedObject | null {
    return this.take("place", () => this.code.placedObject(this.doc, o, this.newId, { suppressSplice })) ? (this.doc.objects.find(({ id }) => id === o.id) ?? null) : null
  }

  part = (def: string, at: Point, turn = this.anyTurn()) => this.put(this.made(def, at, turn))

  board(def = this.random.pick(BOARDS), turn = this.anyTurn()): PlacedObject | null {
    const beside = this.doc.objects.filter(isBoard).at(-1)
    const { between, chance } = this.random
    if (!beside) return this.part(def, { x: this.cells(between(20, 60)), y: this.cells(between(20, 60)) }, turn)
    const box = this.boxOf(beside)
    const gap = this.cells(this.gapBetweenBoards ?? between(2, 20))
    const askew = this.cells(between(-6, 6))
    return this.part(def, this.onLattice(chance(0.5) ? { x: box.x + box.w + gap, y: box.y + askew } : { x: box.x + askew, y: box.y + box.h + gap }), turn)
  }

  dock(on: PlacedObject, def: string): PlacedObject | null {
    const loose = this.made(def, { x: 0, y: 0 }, this.anyTurn())
    const [own, theirs] = [this.usablePins(loose), this.usablePins(on)]
    if (!own.length || !theirs.length) return null
    const [pin, seat] = [this.random.pick(own).at, this.random.pick(theirs).at]
    return this.put({ ...loose, x: seat.x - pin.x, y: seat.y - pin.y })
  }

  seated(on: PlacedObject, def: string): PlacedObject | null {
    const seats = this.usablePins(on).map((p) => p.at)
    const free = new Set(seats.map((at) => `${at.x},${at.y}`))
    const turns = ([0, 90, 180, 270] as Rotation[]).flatMap((rotation) => [false, true].map((mirror) => ({ rotation, mirror })))
    const fits = turns.flatMap((turn) => {
      const loose = this.made(def, { x: 0, y: 0 }, turn)
      const own = this.usablePins(loose).map((p) => p.at)
      return seats.map((seat) => ({ x: seat.x - own[0].x, y: seat.y - own[0].y })).filter(({ x, y }) => own.every((at) => free.has(`${at.x + x},${at.y + y}`))).map((at) => ({ ...loose, ...at }))
    })
    const put = fits.length ? this.put(this.random.pick(fits), true) : null
    if (put) this.count("every pin in a header")
    return put
  }

  partOnEveryPin(module: PlacedObject, pool: readonly string[]) {
    for (const { at: seat } of this.usablePins(module)) {
      const loose = this.made(this.random.pick(pool), { x: 0, y: 0 }, this.anyTurn())
      const own = this.random.pick(this.usablePins(loose)).at
      this.put({ ...loose, x: seat.x - own.x, y: seat.y - own.y }, true)
    }
  }

  private placesAcross(o: PlacedObject, near: readonly Point[], far: readonly Point[]): Point[] {
    const own = this.usablePins(o).map((p) => p.at)
    const has = new Set(own.map((at) => `${at.x},${at.y}`))
    const steps = new Set(near.flatMap((seat) => far.map((next) => `${next.x - seat.x},${next.y - seat.y}`)))
    const reaches = [...steps].map((step) => step.split(",").map(Number))
    const first = own.filter((at) => reaches.some(([dx, dy]) => has.has(`${at.x + dx},${at.y + dy}`)))
    return near.flatMap((seat) => first.filter((at) => far.some((next) => has.has(`${at.x + next.x - seat.x},${at.y + next.y - seat.y}`))).map((at) => ({ x: seat.x - at.x, y: seat.y - at.y })))
  }

  plugAcross(board: PlacedObject, headers?: readonly [string, string]): PlacedObject | null {
    const headerOf = (key: string) => key.slice(board.id.length + 1).replace(/-[^-]*$/, "")
    const seats = this.usablePins(board)
    const [one, other] = headers ?? [headerOf(this.random.pick(seats).key), headerOf(this.random.pick(seats).key)]
    if (one === other) return null
    const [near, far] = [one, other].map((header) => seats.filter((p) => headerOf(p.key) === header).map((p) => p.at))
    const parts = this.code.allDefs().filter((def) => !isBoard({ def: def.id }))
    for (let tries = 0; tries < 40; tries++) {
      const loose = this.made(this.random.pick(parts).id, { x: 0, y: 0 }, this.anyTurn())
      const places = this.placesAcross(loose, near, far)
      if (!places.length) continue
      const put = this.put({ ...loose, ...this.random.pick(places) }, true)
      if (!put) continue
      this.count("plugged into two headers")
      return put
    }
    return null
  }

  wire(from: Point, to: Point, { corners = [], mode, color }: Drawn = {}): boolean {
    const { code, newId } = this
    return this.take("wire", () => {
      const wiring = this.wiring()
      const started = code.startDrawing(wiring, code.drawEndAt(wiring, from), color)
      if (code.isRefusal(started)) return null
      let drawing = mode ? code.withLineMode(started, mode) : started
      for (const corner of corners) {
        const next = code.withCorner(this.doc, wiring, code.pointerAt(drawing, corner), corner)
        if (!code.isRefusal(next)) drawing = next
      }
      const drawn = code.drawnTo(this.doc, wiring, this.random.chance(0.2) ? code.flipPosture(drawing) : drawing, code.drawEndAt(wiring, to), newId)
      return code.isRefusal(drawn) ? null : drawn
    })
  }

  connect(from: { key: string; at: Point }, to: { key: string; at: Point }, drawn?: Drawn): boolean {
    const before = this.doc
    if (!this.wire(from.at, to.at, drawn)) {
      this.count("connection refused")
      return false
    }
    const { view } = wiringIn(this.code, this.doc)
    if (view.netOfPin(from.key) !== undefined && view.netOfPin(from.key) === view.netOfPin(to.key)) return true
    this.doc = before
    this.past.pop()
    this.count("connection discarded")
    return false
  }

  anyColour = (p: number) => (this.random.chance(p) ? { color: this.random.pick(COLOURS) } : {})

  connectAnyTwo(a = this.anyPart(), b = this.anyPart()) {
    const [from, to] = [a, b].map((o) => (o ? this.usablePins(o) : []))
    if (!from.length || !to.length) return
    const { pick, chance, between, next } = this.random
    const [p, q] = [pick(from), pick(to)]
    const corners = chance(0.35)
      ? Array.from({ length: between(1, 4) }, () => this.onLattice({ x: p.at.x + (q.at.x - p.at.x) * next() + this.cells(between(-6, 6)), y: p.at.y + (q.at.y - p.at.y) * next() + this.cells(between(-6, 6)) }))
      : []
    this.connect(p, q, { corners, ...(chance(0.1) && { mode: pick(["45", "any"] as const) }), ...this.anyColour(0.3) })
  }

  connectBoard() {
    const board = this.anyBoard()
    const others = this.doc.objects.filter((o) => o !== board)
    if (board) this.connectAnyTwo(board, others.length && this.random.chance(0.85) ? this.random.pick(others) : board)
  }

  drag(ids: ReadonlySet<string>, by: Point, detach = false) {
    const { code } = this
    this.landed(detach ? "detach" : "drag", () => {
      const scene = { objects: this.doc.objects, routes: [], grid: code.GRID }
      const moving = this.doc.objects.filter((o) => ids.has(o.id))
      const bodies = code.placementCheck(scene, moving)
      const at = bodies(by.x, by.y) ? code.landingOffset([bodies, code.contactCheck(scene, moving)], by.x, by.y, code.GRID) : by
      return at.x || at.y ? new code.PartDrag(this.doc, this.wiring(), { objects: ids }, { detach }).landed(at.x, at.y, this.newId) : { doc: this.doc }
    })
  }

  bend() {
    const wire = this.random.pick(this.doc.wires)
    if (!wire) return
    const by = this.cells(this.random.between(-4, 4))
    const upright = wire.a.x === wire.b.x
    this.landed("bend", () => new this.code.SegmentDrag(this.doc, this.wiring(), wire.id).landed(upright ? by : 0, upright ? 0 : by, this.newId))
  }

  rotate(ids: ReadonlySet<string>) {
    const { chance, pick } = this.random
    this.landed("rotate", () => (chance(0.8) ? new this.code.TurnRun(this.doc, this.wiring(), ids).turned(pick([1, -1]), this.newId) : this.code.turnedAlone(this.doc, ids, 1, this.newId)))
  }

  mirror(ids: ReadonlySet<string>) {
    const axis: FlipAxis = this.random.pick(["horizontal", "vertical"])
    this.landed("mirror", () => (this.random.chance(0.8) ? this.code.flippedWithWires(this.doc, this.wiring(), ids, axis, this.newId) : this.code.flippedAlone(this.doc, ids, axis, this.newId)))
  }

  remove(objects: ReadonlySet<string>, wires: ReadonlySet<string>) {
    this.take("delete", () => this.code.removed(this.doc, objects, wires, this.newId))
  }

  undo() {
    const before = this.past.pop()
    if (!before) return
    this.doc = before
    this.count("undo")
  }

  someParts = (n: number) => new Set(Array.from({ length: n }, () => this.anyPart()).flatMap((o) => (o ? [o.id] : [])))

  paste() {
    const ids = this.someParts(this.random.between(1, 4))
    this.take("paste", () => {
      const clip = ids.size ? this.code.clipOf(this.doc, ids, this.wiring()) : null
      const renamed = new Map<string, string>()
      const idFor = (old: string) => {
        const id = renamed.get(old) ?? this.newId()
        renamed.set(old, id)
        return id
      }
      return clip && this.code.pastedInto(this.doc, clip, this.cells(this.random.between(-30, 60)), this.cells(this.random.between(-30, 60)), idFor, this.newId)
    })
  }

  tap() {
    const wire = this.random.pick(this.doc.wires)
    const part = this.anyPart()
    const pins = part ? this.usablePins(part) : []
    if (!wire || !pins.length) return
    const along = this.random.next()
    this.wire(this.random.pick(pins).at, this.onLattice({ x: wire.a.x + (wire.b.x - wire.a.x) * along, y: wire.a.y + (wire.b.y - wire.a.y) * along }))
  }

  joinCrossing() {
    const wire = this.random.pick(this.doc.wires)
    if (!wire || wire.a.x !== wire.b.x) return
    this.take("junction", () => {
      const wiring = this.wiring()
      for (const other of this.doc.wires) {
        if (other.a.y !== other.b.y) continue
        const joined = this.code.junctionAt(this.doc, wiring, { x: wire.a.x, y: other.a.y }, this.newId)
        if (!("refused" in joined)) return joined
      }
      return null
    })
  }

  swapVariant() {
    const part = this.anyPart()
    const choice = part && this.random.pick(this.code.variantChoices?.(part.def) ?? [])
    if (choice && choice.id !== part.def) this.take("variant", () => this.code.variantSwapped(this.doc, this.wiring(), part.id, choice.id, part.props, choice.rewires, this.newId))
  }

  reroute() {
    const wire = this.random.pick(this.doc.wires)
    if (wire) this.take("reroute", () => this.code.reroutedRuns(this.doc, [wire.id], this.newId, this.wiring()).doc)
  }

  moveLabel() {
    const part = this.anyPart()
    if (!part) return
    const { pick, between } = this.random
    const moved = this.code.withLibrary(this.doc.library, () => this.code.withFieldMoved(part, pick(["ref", "value"] as const), this.cells(between(-3, 3)), this.cells(between(-3, 3)), this.code.GRID))
    this.take("label", () => (moved === part ? null : { ...this.doc, objects: this.doc.objects.map((o) => (o === part ? moved : o)) }))
  }

  describe() {
    const part = this.anyPart()
    if (!part) return
    const { pick, below, chance } = this.random
    const props = pick<Record<string, string>>([{ ref: `X${below(99)}` }, { value: `${below(999)} Ω` }, { ref: "" }, { ref: "Плата №1 <b>" }, { note: "a:b" }, { firmware: "blink.elf", firmwareData: "AAECAw==", clock: "8 MHz" }])
    const project = isBoard(part) && chance(0.5) && { project: [{ path: "Core/Src/main.c", content: "int main(void){for(;;);}\n" }], build: { opt: "-O2" }, debug: { breakpoints: [], watches: ["counter"] } }
    this.take("describe", () => ({ ...this.doc, objects: this.doc.objects.map((o) => (o === part ? ({ ...o, props: { ...o.props, ...props }, ...project } as PlacedObject) : o)) }))
  }

  setStates() {
    const { chance, between } = this.random
    const parts = { ...this.doc.parts }
    for (const o of this.doc.objects)
      for (const part of this.defOf(o)?.parts ?? []) {
        if (!chance(0.35)) continue
        const { type, initial } = part as { type: string; initial?: object }
        const key = `${o.id}:${part.id}`
        if (type === "knob") parts[key] = { turns: between(-9, 9) }
        else if (initial || ["switch", "jumper", "usb", "dc", "button", "logic"].includes(type)) parts[key] = { ...parts[key], on: chance(0.5) }
      }
    this.take("states", () => ({ ...this.doc, parts }))
  }

  edit() {
    const { next, between, chance, pick } = this.random
    const by = (reach: number) => ({ x: this.cells(between(-reach, reach)), y: this.cells(between(-reach, reach)) })
    const choices: [number, () => void][] = [
      [22, () => this.drag(this.someParts(1), by(10))],
      [10, () => this.drag(this.someParts(6), by(10))],
      [6, () => this.drag(this.someParts(1), by(6), true)],
      [12, () => this.bend()],
      [8, () => this.rotate(this.someParts(between(1, 3)))],
      [6, () => this.mirror(this.someParts(between(1, 3)))],
      [6, () => this.remove(chance(0.4) ? this.someParts(1) : new Set(), new Set(chance(0.7) && this.doc.wires.length ? [pick(this.doc.wires).id] : []))],
      [6, () => this.undo()],
      [6, () => this.tap()],
      [4, () => this.paste()],
      [4, () => this.moveLabel()],
      [3, () => this.describe()],
      [2, () => this.reroute()],
      [2, () => this.joinCrossing()],
      [3, () => this.swapVariant()],
    ]
    let drawn = next() * choices.reduce((sum, [weight]) => sum + weight, 0)
    for (const [weight, run] of choices) {
      drawn -= weight
      if (drawn < 0) return run()
    }
  }
}
