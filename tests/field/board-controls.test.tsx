import { createRoot } from "react-dom/client"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { commands } from "vitest/browser"
import { partStatesOf } from "@/components/field/board/live-board"
import { BoardPreview } from "@/docs/BoardAssembly"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { capsOf, readControl } from "@/schematic/boards/controls"
import { partBoxes } from "@/schematic/boards/focus"
import { joystickReach, type Placement } from "@/schematic/boards/layout"
import type { Point } from "@/schematic/geometry"
import { GRID } from "@/schematic/grid"
import { jumperLayout, jumperPatterns } from "@/schematic/jumper"
import { turnedBy } from "@/schematic/oriented-box"
import { withSettings } from "@/schematic/part-settings"
import { encoderSize } from "@/schematic/push-encoder"
import { allDefs } from "@/schematic/registry"
import { slideCases } from "@/schematic/slide-switch"
import type { ComponentDef, Schematic } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { closeDrawing, openDrawing } from "./drawing"

type Kind = Placement["kind"]
type Press = { name: string; at: Point; back: Point; held?: true; unseen?: true }
type Presses<K extends Kind> = (part: Placement & { kind: K }, def: ComponentDef) => Press[]

const PAST_THE_CAP = 0.46
const BESIDE_THE_POST = 0.62
const CENTRE: Point = { x: 0, y: 0 }
const toggles = (): Press[] => [{ name: "toggles", at: CENTRE, back: CENTRE }]
const springs = (): Press[] => [{ name: "presses and lets go", at: CENTRE, back: CENTRE, held: true }]
const onPart = (part: Placement, x: number, y: number) => turnedBy(part.angle ?? 0)({ x: "mirror" in part && part.mirror ? -x : x, y })
const sideways = (x: number): Pick<Press, "at" | "back"> => ({ at: { x, y: 0 }, back: { x: -x, y: 0 } })

const operations: { [K in Kind]: Presses<K> | null } = {
  Jumper: (part, def) => {
    const { choices, independent } = jumperPatterns[part.pattern]
    const { posts } = jumperLayout(part.pattern, [])
    const between = (from: number, to: number, along: number) => {
      const [a, b] = [posts[from - 1], posts[to - 1]]
      return onPart(part, a.x + (b.x - a.x) * along, a.y + (b.y - a.y) * along)
    }
    const middle = (choice: number) => between(choices[choice - 1][0], choices[choice - 1][1], 0.5)
    const fitted = capsOf(Number(readControl(part, def, {})))
    const capped = new Set<number>(fitted.flatMap((choice) => [...choices[choice - 1]]))
    return choices.flatMap((pair, i) => {
      const displaced = fitted.includes(i + 1) ? undefined : fitted.find((other) => !independent || choices[other - 1].some((post) => (pair as readonly number[]).includes(post)))
      const press = { name: `posts ${pair.join("–")}`, at: middle(i + 1), back: middle(displaced ?? i + 1) }
      const [near, free] = capped.has(pair[0]) ? pair : [pair[1], pair[0]]
      if (fitted.includes(i + 1) || !capped.has(near) || capped.has(free)) return [press]
      return [press, { ...press, name: `${press.name} right past the cap`, at: between(near, free, PAST_THE_CAP) }, { ...press, name: `${press.name} beside the free post`, at: between(near, free, BESIDE_THE_POST) }]
    })
  },
  SlideSwitch: (part, def) => {
    const { positions, width } = slideCases[part.package]
    if (positions === 2) return toggles()
    const zone = (position: number) => onPart(part, ((position + 0.5) / positions - 0.5) * width, 0)
    const shipped = Number(readControl(part, def, {}))
    return Array.from({ length: positions }, (_, position) => ({ name: `position ${position + 1}`, at: zone(position), back: zone(shipped) })).filter((_, position) => position !== shipped)
  },
  Joystick: () => [["centre", 0, 0], ["up", 0, -1], ["right", 1, 0], ["down", 0, 1], ["left", -1, 0]].map(([name, x, y]) => {
    const at = { x: Number(x) * joystickReach, y: Number(y) * joystickReach }
    return { name: String(name), at, back: at, held: true as const }
  }),
  PushEncoder: (part) => [{ name: "pushes", at: CENTRE, back: CENTRE, held: true }, { name: "turns", ...sideways(encoderSize(part.shaft).width * 0.45) }],
  Trimmer: () => [{ name: "turns", ...sideways(1) }],
  DisplayPanel: (part, def) => def.parts.find(({ id }) => id === part.bind)!.type === "display" ? [{ name: "takes a touch", at: CENTRE, back: CENTRE, held: true, unseen: true }] : [],
  SolderBridge: toggles,
  ZeroOhmLink: toggles,
  ZeroOhmSelector: toggles,
  UsbConnector: toggles,
  DcConnector: toggles,
  EthernetConnector: null,
  PushButton: springs,
  MembraneKey: springs,
  PinHeader: null,
  PrintedAntenna: null,
  RadioModule: null,
  TemporaryRibbon: null,
  Pin: null,
  IcPackage: null,
  SmdLed: null,
  AddressableLed: null,
  UltrasonicTransducer: null,
  GasSensor: null,
  FfcTail: null,
  SealedProbe: null,
  Membrane: null,
  InstrumentCase: null,
  Accelerometer: null,
  ChipResistor: null,
  ChipCapacitor: null,
  ResistorArray: null,
  TantalumCapacitor: null,
  PolarisedCapacitor: null,
  ElectrolyticCan: null,
  ChipDiode: null,
  Transistor: null,
  Crystal: null,
  Inductor: null,
  Transformer: null,
  FerriteBead: null,
  Fuse: null,
  Varistor: null,
  EsdSuppressor: null,
}

const pressesOf = (part: Placement, def: ComponentDef) => (operations[part.kind] as Presses<Kind> | null)?.(part, def) ?? []

const SMALLEST_PX = 24
const LARGEST_CELL_PX = 80
const zoomFor = (parts: readonly Placement[], def: ComponentDef) =>
  Math.min(LARGEST_CELL_PX, SMALLEST_PX * MM_PER_CELL / Math.min(...parts.flatMap((part) => partBoxes(part, def).map(({ width, height }) => Math.min(width, height)))))

const ROLES = "[role=button],[role=switch],[role=slider],[role=spinbutton],[role=checkbox],[data-touch],.joystick[tabindex]"
const looksOperable = (node: Element) => node.matches(ROLES) || getComputedStyle(node).cursor === "pointer"

function operableLooking(root: Element) {
  const found = new Map<string, number>()
  for (const node of root.querySelectorAll("*")) {
    if (node.closest("[data-pin],[data-pcb]") || !looksOperable(node)) continue
    const ref = node.closest("[data-ref]")?.getAttribute("data-ref") ?? `outside every part: ${node.outerHTML.slice(0, 120)}`
    found.set(ref, (found.get(ref) ?? 0) + Number(node.matches(ROLES)))
  }
  return found
}

const PAINT = ["x", "y", "width", "height", "cx", "cy", "r", "rx", "d", "points", "transform", "fill", "stroke", "opacity", "style"]
const picture = (part: Element) => [...part.querySelectorAll("*")].map((node) => [node.tagName, ...PAINT.map((name) => node.getAttribute(name))].join("|")).join("\n")

async function docsPage(id: string) {
  const host = document.createElement("div")
  host.style.cssText = "position:fixed;inset:0"
  document.body.append(host)
  const root = createRoot(host)
  root.render(<BoardPreview model={id} zoom={300} />)
  await vi.waitFor(() => expect(host.querySelector("[data-board-view] [data-ref]")).toBeTruthy(), { timeout: 5000, interval: 20 })
  const looks = operableLooking(host.querySelector("[data-board-view]")!)
  root.unmount()
  host.remove()
  return looks
}

const REACTS_WITHIN = { timeout: 500, interval: 10 }
const boards = allDefs().filter((def) => boardLayoutOf(def)).map((def) => [def.id, def, boardLayoutOf(def)!.parts] as const)

const alone = (def: string, mirror = false) => ({ objects: [{ id: "B", def, x: 20 * GRID, y: 20 * GRID, props: { ref: "B" }, ...(mirror && { mirror }) }], wires: [], parts: {} }) as unknown as Schematic
let drawing: Awaited<ReturnType<typeof openDrawing>>

beforeAll(async () => {
  drawing = await openDrawing(alone(boards[0][0]), false)
})
afterAll(() => closeDrawing())

const placings = boards.flatMap((board) => [[...board, "upright"], [...board, "mirrored"]] as const)

describe.each(placings)("$0 on the field, $3", (id, def, parts, placing) => {
  const operable = parts.filter((part) => pressesOf(part, def).length)
  const presses = operable.flatMap((part) => pressesOf(part, def).map((press) => [`${part.kind} ${part.ref} ${press.name}`, { part, ref: part.ref, ...press }] as const))

  beforeAll(async () => {
    await drawing.replace(alone(id, placing === "mirrored"))
    const wanted = operable.length ? zoomFor(operable, def) : 0
    if (wanted > drawing.scale() * GRID) await drawing.zoomTo(wanted)
  })

  const drawn = (ref: string) => drawing.host.querySelector(`[data-ref="${CSS.escape(ref)}"]`)!
  const reading = (part: Placement) => {
    const { objects, parts: states } = drawing.now()
    return JSON.stringify(readControl(part, def, withSettings(def, objects[0].props, partStatesOf(states, "B"))))
  }
  const document = () => JSON.stringify([drawing.now().parts, drawing.now().objects])

  it.for(presses)("%s", async ([, { part, ref, at, back, held, unseen }]) => {
    drawing.field.deselectAll()
    drawing.centre(drawing.at(ref))
    const target = drawing.at(ref, at)
    const start = { document: document(), reading: reading(part), picture: picture(drawn(ref)) }
    const under = globalThis.document.elementFromPoint(target.x, target.y)
    const hit = under?.closest("[data-ref]")?.getAttribute("data-ref") ?? under?.outerHTML.slice(0, 120)
    expect(hit, "the part itself is under the pointer").toBe(ref)

    const changed = () => vi.waitFor(() => {
      expect(document(), "the press changes the document").not.toBe(start.document)
      expect(reading(part), "the press changes the state of the part").not.toBe(start.reading)
      if (!unseen) expect(picture(drawn(ref)), "the press changes the drawing").not.toBe(start.picture)
    }, REACTS_WITHIN)
    const returned = () => vi.waitFor(() => {
      expect(reading(part), "the part returns to its state").toBe(start.reading)
      expect(picture(drawn(ref)), "the part returns to its drawing").toBe(start.picture)
    }, REACTS_WITHIN)

    await commands.mouse("down", target.x, target.y)
    if (held) {
      try {
        await changed()
      } finally {
        await commands.mouse("up", target.x, target.y)
      }
      return returned()
    }
    await commands.mouse("up", target.x, target.y)
    await changed()
    const again = drawing.at(ref, back)
    await commands.mouse("down", again.x, again.y)
    await commands.mouse("up", again.x, again.y)
    await returned()
  })

  it.runIf(placing === "upright")("only what reacts looks operable, and the documentation page operates nothing more", async () => {
    const looks = operableLooking(drawing.host.querySelector("[data-slot=dot-field-content]")!)
    const pressed = new Map(operable.map((part) => [part.ref, pressesOf(part, def).length]))
    expect.soft([...looks].filter(([ref, controls]) => (pressed.get(ref) ?? 0) < Math.max(1, controls)), "looks operable, but no press above covers it").toEqual([])
    expect.soft([...pressed.keys()].filter((ref) => !looks.has(ref)), "can be operated, but does not look so on the field").toEqual([])
    const onPage = await docsPage(id)
    const previewLamps = new Set(parts.filter(({ kind }) => kind === "SmdLed").map(({ ref }) => ref))
    expect.soft([...onPage.keys()].filter((ref) => !looks.has(ref) && !previewLamps.has(ref)), "operable in the documentation, dead on the field").toEqual([])
    expect.soft([...looks.keys()].filter((ref) => !onPage.has(ref)), "operable on the field, dead in the documentation").toEqual([])
  })
})
