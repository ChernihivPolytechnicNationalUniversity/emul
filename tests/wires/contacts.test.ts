import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { ContactIndex, contactsAfterMove, pinContacts } from "@/schematic/contacts"
import { examples } from "@/schematic/examples"
import { GRID, objectPins, objectRect } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { SpatialIndex } from "@/schematic/spatial"
import { pinKey, type ComponentDef, type PlacedObject, type Schematic } from "@/schematic/types"
import { joined } from "../lib/joined"
import { example } from "../lib/wire-bench"
import { random } from "../lib/wire-reference"

const movedBy = (objects: readonly PlacedObject[], moving: ReadonlySet<string>, dx: number, dy: number) =>
  objects.map((o) => (moving.has(o.id) ? { ...o, x: o.x + dx, y: o.y + dy } : o))
const touching = (objects: readonly PlacedObject[]) => new Set(new ContactIndex().of(objects, GRID).groups.keys())
const committedChanges = (objects: readonly PlacedObject[], moving: ReadonlySet<string>, dx: number, dy: number) => {
  const before = touching(objects)
  const after = touching(movedBy(objects, moving, dx, dy))
  return [...new Set([...before, ...after])].filter((key) => before.has(key) !== after.has(key)).map((key) => `${key}=${after.has(key)}`).sort()
}
const previewed = (changes: ReadonlyMap<string, { contact: boolean }>) => [...changes].map(([key, c]) => `${key}=${c.contact}`).sort()

const OFFSETS = [[1, 0], [0, -1], [-2, 0], [3, 2], [0, 4]] as const
const ROTATIONS = [0, 45, 90, 135, 180, 225, 270, 315] as const

/** 400 small parts piled on 25×25 cells. */
function pile(seed: number): PlacedObject[] {
  const rng = random(seed)
  return Array.from({ length: 400 }, (_, i) => ({ id: `j${i}`, def: rng.pick(["resistor", "led", "ground", "pushbutton"]), x: rng.int(0, 24) * GRID, y: rng.int(0, 24) * GRID, rotation: rng.pick(ROTATIONS) }))
}

const EPS = 0.01
const brute = (objects: readonly PlacedObject[]) => {
  const placed = objects.flatMap((o) => objectPins(o, GRID).filter((p) => p.pin.kind !== "nc"))
  const { find, join } = joined<string>()
  const met = new Set<string>()
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i]
      const b = placed[j]
      if (a.key === b.key || Math.abs(a.point.x - b.point.x) >= EPS || Math.abs(a.point.y - b.point.y) >= EPS) continue
      met.add(a.key)
      met.add(b.key)
      join(a.key, b.key)
    }
  }
  const out = new Map<string, string>()
  for (const key of met) out.set(key, find(key))
  return out
}
const partition = (m: ReadonlyMap<string, string>) => {
  const groups = new Map<string, string[]>()
  for (const [key, root] of m) {
    const list = groups.get(root)
    if (list) list.push(key)
    else groups.set(root, [key])
  }
  return [...groups.values()].map((list) => [...list].sort().join(" ")).sort().join(" | ")
}

describe("pins in contact", () => {
  describe("found in a document", () => {
    it("are the ones a sweep over every pair finds, on every example and in a pile of parts", () => {
      const wrong = [...examples.map((e) => [e.id, e.build(GRID).objects] as const), ["a pile", pile(20260917)] as const]
        .filter(([, objects]) => partition(pinContacts(objects, GRID).groups) !== partition(brute(objects))).map(([name]) => name)
      expect(wrong).toEqual([])
      expect(brute(pile(20260917)).size, "the pile has contacts to compare").toBeGreaterThan(0)
    })

    it("join across a cell edge, and stay apart at 0.4 px", () => {
      const pinOffset = objectPins({ id: "probe", def: "ground", x: 0, y: 0 }, GRID)[0].point
      const groundAt = (id: string, x: number) => ({ id, def: "ground", x: x - pinOffset.x, y: -pinOffset.y })
      const straddling = [groundAt("a", 0.5 - 1e-7), groundAt("b", 0.5 + 1e-7)]
      expect.soft(pinContacts(straddling, GRID).groups.size, "two pins 2e-7 apart across a cell edge join").toBe(2)
      expect.soft(partition(pinContacts(straddling, GRID).groups), "…and the brute-force sweep agrees").toBe(partition(brute(straddling)))
      const apart = [groundAt("a", 0.5 - 0.2), groundAt("b", 0.5 + 0.2)]
      expect.soft(pinContacts(apart, GRID).groups.size, "two pins 0.4 px apart stay separate").toBe(0)
    })

    it("join across a pixel edge under a board turned by 45°", () => {
      const nucleo: PlacedObject = { id: "n", def: "nucleo-f429zi", x: 0, y: 0, rotation: 45 }
      const offEdge = (v: number) => Math.abs(v - Math.floor(v) - 0.5)
      const pin = objectPins(nucleo, GRID).reduce((best, p) => (p.pin.kind !== "nc" && offEdge(p.point.y) < offEdge(best.point.y) ? p : best))
      expect.soft(offEdge(pin.point.y), "a pin sits within a thousandth or so of a pixel edge").toBeLessThan(1.5e-3)
      const across = Math.floor(pin.point.y) + 0.5 + (pin.point.y % 1 < 0.5 ? 0.0015 : -0.0015)
      const pinOffset = objectPins({ id: "probe", def: "ground", x: 0, y: 0 }, GRID)[0].point
      const objects = [nucleo, { id: "g", def: "ground", x: pin.point.x - pinOffset.x, y: across - pinOffset.y }]
      const found = new ContactIndex().of(objects, GRID).groups
      expect.soft(found.has(pinKey("g", "GND")) && found.has(pin.key), "a ground 0.002 px across that edge joins the pin").toBe(true)
      expect.soft(partition(found), "…and the brute-force sweep agrees").toBe(partition(brute(objects)))
    })

    it("join between two pins of one part drawn on one spot", () => {
      const resistor = getDef("resistor")!
      const [first, second] = resistor.pins
      const twin: ComponentDef = { ...resistor, id: "twin", pins: [first, { ...second, x: first.x, y: first.y }] }
      const defOf = (id: string) => (id === twin.id ? twin : getDef(id))
      const keys = [pinKey("t", first.id), pinKey("t", second.id)]
      const root = keys[0] < keys[1] ? keys[0] : keys[1]
      for (const rotation of [0, 45, 90, 135] as const) {
        const found = new ContactIndex(defOf).of([{ id: "t", def: twin.id, x: 0, y: 0, rotation }], GRID)
        expect.soft(Object.fromEntries(found.groups), `two pins drawn on one spot join, turned ${rotation}°`).toEqual({ [keys[0]]: root, [keys[1]]: root })
      }
      const index = new ContactIndex(defOf)
      const others = [0, 1, 2].map((i): PlacedObject => ({ id: `r${i}`, def: "resistor", x: 0, y: (i + 1) * 4 * GRID }))
      expect.soft(index.of([{ id: "t", def: twin.id, x: 0, y: 0 }, ...others], GRID).groups.size, "beside three resistors").toBe(2)
      expect.soft(index.of(others, GRID).groups.size, "…and gone with the part").toBe(0)
    })

    it("stay right on one index kept across 120 edits around a board", () => {
      const rng = random(20261012)
      const parts = ["resistor", "led", "ground", "pushbutton"]
      let board: PlacedObject = { id: "board", def: "open746i-c", x: 0, y: 0 }
      const headerPins = () => objectPins(board, GRID).filter((p) => p.pin.kind !== "nc")
      let made = 0
      const part = (): PlacedObject => {
        const id = `p${made++}`
        const def = rng.pick(parts)
        const rotation = rng.pick(ROTATIONS)
        const mirror = rng.next() < 0.25
        if (rng.next() < 0.3) return { id, def, rotation, mirror, x: Math.round(rng.next() * 80) * GRID, y: Math.round(rng.next() * 60) * GRID }
        const pins = objectPins({ id, def, x: 0, y: 0, rotation, mirror }, GRID)
        const own = rng.pick(pins).point
        const onto = rng.pick(headerPins()).point
        return { id, def, rotation, mirror, x: onto.x - own.x, y: onto.y - own.y }
      }
      let objects: PlacedObject[] = [board, ...Array.from({ length: 40 }, part)]
      const index = new ContactIndex()
      const kindOf = new Map(objects.flatMap((o) => objectPins(o, GRID)).map((p) => [p.key, p.pin.kind]))
      let mismatches = 0
      let contacts = 0
      for (let step = 0; step < 120; step++) {
        const roll = rng.next()
        if (roll < 0.05) objects = [board, ...Array.from({ length: 40 }, part)]
        else if (roll < 0.15) {
          board = { ...board, x: board.x + rng.pick([-2, -1, 1, 2]) * GRID, rotation: rng.next() < 0.3 ? rng.pick([0, 90, 180, 270] as const) : board.rotation }
          objects = objects.map((o) => (o.id === board.id ? board : o))
        } else if (roll < 0.3) objects = objects.filter((o) => o.id === board.id || rng.next() > 0.1)
        else if (roll < 0.45) objects = [...objects, part(), part()]
        else {
          const moving = new Set(Array.from({ length: 1 + Math.floor(rng.next() * 3) }, () => rng.pick(objects).id))
          moving.delete(board.id)
          objects = objects.map((o) => (moving.has(o.id) ? { ...part(), id: o.id } : o))
        }
        for (const o of objects) for (const p of objectPins(o, GRID)) kindOf.set(p.key, p.pin.kind)
        const found = index.of(objects, GRID)
        const want = brute(objects)
        contacts += found.groups.size
        if (partition(found.groups) !== partition(want)) mismatches++
        if ([...found.groups].some(([key, root]) => root > key || found.groups.get(root) !== root)) mismatches++
        if ([...found.kinds].some(([key, kind]) => kindOf.get(key) !== kind) || found.kinds.size !== want.size) mismatches++
      }
      expect.soft(mismatches, "every step agrees with the sweep: groups, smallest key as root, kinds").toBe(0)
      expect.soft(contacts, "…and the steps did join pins").toBeGreaterThan(200)
    })

    it("come back as the same map until the answer changes", () => {
      const { doc, place } = builder(GRID)
      const r1 = place("resistor", 0, 0)
      const r2 = place("resistor", 20, 0)
      const at = (o: { id: string }, x: number): Schematic => ({ ...doc, objects: doc.objects.map((p) => (p.id === o.id ? { ...p, x: x * GRID } : p)) })

      const apart = pinContacts(doc.objects, GRID)
      expect.soft(pinContacts(doc.objects, GRID) === apart, "asking twice about one document").toBe(true)
      expect.soft(apart.groups.size, "nothing touches to begin with").toBe(0)
      const shifted = at(r2, 30)
      expect.soft(pinContacts(shifted.objects, GRID) === apart, "a move that touches nothing keeps the same map").toBe(true)
      const meeting = at(r2, 4)
      const met = pinContacts(meeting.objects, GRID)
      expect.soft(met === apart, "a move that lands a pin on another does not").toBe(false)
      expect.soft(met.groups.size, "…and the two pins are grouped").toBe(2)
      expect.soft(met.kinds.size, "…and the kinds came with them").toBe(2)
      expect.soft([...met.groups.keys()].sort(), "the pins are R1.2 and R2.1").toEqual([pinKey(r1.id, "2"), pinKey(r2.id, "1")].sort())
      expect.soft(pinContacts(at(r2, 4).objects, GRID) === met, "…and asking again about the same contact keeps the map").toBe(true)
      const parted = pinContacts(at(r2, 20).objects, GRID)
      expect.soft(parted.groups.size, "moving apart again drops the contact").toBe(0)
      expect.soft(pinContacts(at(r2, 25).objects, GRID) === parted, "…and settles back on the empty map").toBe(true)
    })
  })

  describe("after a drag, before it lands", () => {
    it("are the ones the drop would give, on every example and in a pile of parts", () => {
      const wrong: string[] = []
      let seen = 0
      const compare = (name: string, objects: readonly PlacedObject[], moving: ReadonlySet<string>) => {
        const changes = contactsAfterMove(objects, moving, GRID)
        for (const [x, y] of OFFSETS) {
          const got = previewed(changes(x * GRID, y * GRID))
          seen += got.length
          if (got.join(" ") !== committedChanges(objects, moving, x * GRID, y * GRID).join(" ")) wrong.push(`${name} by (${x}, ${y}): ${got.join(" ")}`)
        }
      }
      for (const { id, build } of examples) {
        const { objects } = build(GRID)
        for (const o of objects) compare(`${id} ${o.props?.ref ?? o.def}`, objects, new Set([o.id]))
      }
      const piled = pile(20261001)
      for (let start = 0; start < piled.length; start += 40) compare(`pile ${start}`, piled, new Set(piled.slice(start, start + 7).map((o) => o.id)))
      expect(wrong).toEqual([])
      expect(seen, "the moves did make and break contacts").toBeGreaterThan(0)
    })

    it("part for a docked 7-inch LCD lifted off its header, and are back when it is put back", () => {
      const doc = example("open746-lcd")
      const lcd = doc.objects.find((o) => o.def === "lcd7-f")!
      const moving = new Set([lcd.id])
      const docked = [...pinContacts(doc.objects, GRID).groups.keys()]
      const changes = contactsAfterMove(doc.objects, moving, GRID)
      const lifted = changes(0, 3 * GRID)
      expect.soft(docked.length, "the panel starts docked on its pins").toBeGreaterThanOrEqual(80)
      expect.soft([...lifted.keys()].sort(), "three cells down, every docked pin on both sides parts").toEqual(docked.sort())
      expect.soft(changes(0, GRID).size, "one cell down, the top row sits on P15's bottom row: only half part").toBe(docked.length / 2)
      expect.soft([...lifted.values()].every((c) => !c.contact), "…and none of them is in contact").toBe(true)
      expect.soft(changes(0, 0).size, "back where it was, nothing differs").toBe(0)
      expect.soft(changes(GRID * 40, GRID * 40).size, "far away, the same pins as three cells off").toBe(docked.length)
    })

    it("form when a resistor slides onto another's lead", () => {
      const { doc, place } = builder(GRID)
      const r1 = place("resistor", 0, 0)
      const r2 = place("resistor", 6, 0)
      const changes = contactsAfterMove(doc.objects, new Set([r2.id]), GRID)
      expect.soft(previewed(changes(-2 * GRID, 0)), "R2.1 lands on R1.2").toEqual([`${pinKey(r1.id, "2")}=true`, `${pinKey(r2.id, "1")}=true`].sort())
      expect.soft(changes(-GRID, 0).size, "a cell short of it, no contact").toBe(0)
    })

    it("name the pins they meet, so the dot takes their net's colour", () => {
      const { doc, place } = builder(GRID)
      const r1 = place("resistor", 0, 0)
      const r2 = place("resistor", 6, 0)
      const meeting = contactsAfterMove(doc.objects, new Set([r2.id]), GRID)(-2 * GRID, 0)
      expect.soft(meeting.get(pinKey(r2.id, "1"))?.touching, "R2.1 meets R1.2").toEqual([pinKey(r1.id, "2")])
      expect.soft(meeting.get(pinKey(r1.id, "2"))?.touching, "…and R1.2 meets R2.1").toEqual([pinKey(r2.id, "1")])
    })

    it("stay between two parts carried together", () => {
      const { doc, place } = builder(GRID)
      const r1 = place("resistor", 0, 0)
      const r2 = place("resistor", 4, 0)
      const r3 = place("resistor", 8, 0)
      const changes = contactsAfterMove(doc.objects, new Set([r1.id, r2.id]), GRID)
      expect.soft(previewed(changes(0, GRID)), "R2–R3 parts, R1–R2 stays").toEqual([`${pinKey(r2.id, "2")}=false`, `${pinKey(r3.id, "1")}=false`].sort())
    })

    it("part for a pin outside its part's box, across a spatial bucket's edge", () => {
      const lcd: PlacedObject = { id: "lcd", def: "lcd7-f", x: 0, y: 33 * GRID }
      const pin1 = objectPins(lcd, GRID).find(({ pin }) => pin.id === "1")!.point
      const probe = objectPins({ id: "probe", def: "resistor", x: 0, y: 0 }, GRID).find(({ pin }) => pin.id === "2")!.point
      const r: PlacedObject = { id: "r", def: "resistor", x: pin1.x - probe.x, y: pin1.y - probe.y }
      const objects = [lcd, r]
      expect.soft(Math.floor(objectRect(r, GRID).y / (32 * GRID)), "the resistor sits a spatial bucket above the LCD's box").toBeLessThan(Math.floor(objectRect(lcd, GRID).y / (32 * GRID)))
      expect.soft(pinContacts(objects, GRID).groups.has(pinKey("r", "2")), "the resistor touches LCD pin 1").toBe(true)
      const index = new SpatialIndex(objects, GRID)
      const changes = contactsAfterMove(objects, new Set(["lcd"]), GRID, (area) => index.query(area))(0, GRID)
      expect.soft(previewed(changes), "a cell down, both part").toEqual(committedChanges(objects, new Set(["lcd"]), 0, GRID))
      expect.soft(changes.size, "…and there is something to part").toBe(2)
      const fromTheResistor = contactsAfterMove(objects, new Set(["r"]), GRID, (area) => index.query(area))(0, -GRID)
      expect.soft(previewed(fromTheResistor), "the resistor carried a cell up off the still LCD parts too").toEqual(committedChanges(objects, new Set(["r"]), 0, -GRID))
      expect.soft(fromTheResistor.size, "…both pins").toBe(2)
    })

    it("part for pins a few thousandths of a pixel apart, as for the drop", () => {
      for (const [ax, bx] of [[0, 96.005], [0.497, 96.503]]) {
        const objects: PlacedObject[] = [{ id: "a", def: "resistor", x: ax, y: 0 }, { id: "b", def: "resistor", x: bx, y: 0 }]
        expect.soft(pinContacts(objects, GRID).groups.size, `${ax} and ${bx}: the drop joins them`).toBe(2)
        expect.soft(previewed(contactsAfterMove(objects, new Set(["b"]), GRID)(0, GRID)), `${ax} and ${bx}: a cell down they part`).toEqual(committedChanges(objects, new Set(["b"]), 0, GRID))
      }
    })

    it("are looked for only around the carried parts, however far apart they are", () => {
      const tiles: PlacedObject[] = []
      for (let row = 0; row < 20; row++) for (let col = 0; col < 20; col++) tiles.push({ id: `t${row}-${col}`, def: "resistor", x: col * 10 * GRID, y: row * 10 * GRID })
      const index = new SpatialIndex(tiles, GRID)
      const seen = new Set<string>()
      const near = (area: { x: number; y: number; w: number; h: number }) => {
        const found = index.query(area)
        for (const o of found) seen.add(o.id)
        return found
      }
      contactsAfterMove(tiles, new Set(["t0-0", "t19-19"]), GRID, near)(GRID, 0)
      expect(seen.size, "a handful of neighbours, not the 400 parts between them").toBeLessThan(40)
    })
  })
})
