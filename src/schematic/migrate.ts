import { GRID, orientationOf, orientPin, pinPoint, type Point } from "./geometry"
import { partsOnTheLattice, uprightOnTheLattice } from "./migrate-lattice"
import { boardsAsLaidOut, underFormerParts } from "./migrate-boards"
import { BOARD_IN_1_28, RENUMBERED_SINCE_1_28 } from "./migrate-open746i-c"
import { contactsOfEarlierReleases, pinsAsTheyAreNow, retiredPinContactsAsWires, retiredPinsInLegacy } from "./migrate-pins"
import { wiresAsSegments } from "./migrate-wires"
import { inNormalForm } from "./wire-edits"
import { seededIds } from "./wires/segment"
import { getDef, getPin, withLibrary } from "./registry"
import { netsOfPinToPinWires, netsOfSegments, rewiredParts, type SavedNets } from "./rewired"
import { partKey, type ComponentDef, type LegacySchematic, type LegacyWire, type PinRef, type PlacedObject, type Schematic } from "./types"

const savedAsHctSelect = (o: PlacedObject) => o.def === "hc595" && o.props?.value === "74HCT595"

function renamedChip(o: PlacedObject): PlacedObject {
  if (!savedAsHctSelect(o)) return o
  const { value: _part, ...props } = o.props ?? {}
  return { ...o, def: "hct595", props }
}

export function migrated(saved: PlacedObject): PlacedObject {
  return uprightOnTheLattice(renamedChip(saved))
}

export type VersionedSchematic = Schematic & { version?: number }

export type SavedSchematic = Omit<Schematic, "wires"> & { wires: unknown[]; version?: number }

export type Upgrade = { doc: Schematic; notes: string[]; rewired: string[]; setOut: string[] }

export class NewerSchematicError extends Error {
  readonly name = "NewerSchematicError"
  readonly version: number

  constructor(version: number) {
    super(`it was saved by a newer version of εmul (format ${version}, this one reads up to ${SCHEMATIC_VERSION})`)
    this.version = version
  }
}

type LegacyUpgrade = { doc: LegacySchematic; notes: string[] }

const FIRST_WITH_THE_RETIRED_PINS = 2

const wireIdsOf = (doc: LegacySchematic) => doc.wires.map((w) => w.id)

const legacySteps: ((doc: LegacySchematic) => LegacyUpgrade)[] = [open746HeadersAsOnTheBoard, (doc) => partsOnTheLattice(doc, seededIds(wireIdsOf(doc), new Set(wireIdsOf(doc))))]

export const SEGMENTS_VERSION = legacySteps.length + 2

type Step = (doc: Schematic) => { doc: Schematic; notes: string[]; setOut?: string[] }

const segmentSteps: Step[] = [(doc) => underFormerParts(doc.objects, () => pinsAsTheyAreNow(doc)), boardsAsLaidOut]

const stepsAfterFreezing = segmentSteps.slice(1)

export const SCHEMATIC_VERSION = SEGMENTS_VERSION + segmentSteps.length

const drawnAsSegments = (wires: unknown) => Array.isArray(wires) && wires.length > 0 && wires.every((w) => !!w && typeof w === "object" && "a" in w && "b" in w && !("from" in w))

export function versionOf(doc: object): number {
  const { version, wires } = doc as { version?: unknown; wires?: unknown }
  if (typeof version === "number" && Number.isInteger(version) && version >= 1) return version
  return drawnAsSegments(wires) ? SEGMENTS_VERSION : 1
}

export const stamped = (doc: Schematic): VersionedSchematic => ({ ...doc, version: SCHEMATIC_VERSION })

export function legacyUpgraded(doc: SavedSchematic | LegacySchematic): LegacyUpgrade {
  const from = versionOf(doc)
  return withLibrary(doc.library, () => underFormerParts(doc.objects, () => {
    const notes: string[] = []
    let now = doc as LegacySchematic
    for (const step of legacySteps.slice(from - 1)) {
      const next = step(now)
      now = next.doc
      notes.push(...next.notes)
    }
    return { doc: now, notes }
  }))
}

const netsAsSaved = (doc: SavedSchematic | LegacySchematic, from: number): SavedNets =>
  from >= SEGMENTS_VERSION
    ? netsOfSegments(doc as Schematic, from === SEGMENTS_VERSION)
    : underFormerParts(doc.objects, () => netsOfPinToPinWires(from === 1 ? open746HeadersAsOnTheBoard(doc as LegacySchematic).doc : (doc as LegacySchematic), from === SEGMENTS_VERSION - 1))

function eachWithItsOwnId(objects: readonly PlacedObject[]): { objects: PlacedObject[]; savedAs: ReadonlyMap<string, string> } {
  const taken = new Set(objects.map((o) => o.id))
  const last = new Map(objects.map((o, i) => [o.id, i]))
  const savedAs = new Map<string, string>()
  const own = objects.map((o, i) => {
    if (last.get(o.id) === i) return o
    let id = `${o.id}~`
    while (taken.has(id)) id += "~"
    taken.add(id)
    savedAs.set(id, o.id)
    return { ...o, id }
  })
  return { objects: own, savedAs }
}

function endsOnThePartWithThePin(saved: SavedSchematic, savedAs: ReadonlyMap<string, string>): SavedSchematic {
  if (!savedAs.size || versionOf(saved) >= SEGMENTS_VERSION) return saved
  return withLibrary(saved.library, () => underFormerParts(saved.objects, () => {
    const partWith = ({ object, pin }: PinRef) => (o: PlacedObject) => (savedAs.get(o.id) ?? o.id) === object && getDef(o.def)?.pins.some((p) => p.id === pin)
    const end = (ref: PinRef): PinRef => {
      const parts = saved.objects.filter(partWith(ref))
      return !parts.length || parts.some((o) => o.id === ref.object) ? ref : { ...ref, object: parts[0].id }
    }
    return { ...saved, wires: (saved as unknown as LegacySchematic).wires.map((w) => ({ ...w, from: end(w.from), to: end(w.to) })) }
  }))
}

const asNumber = (at: number) => (typeof at === "string" && Number.isFinite(Number(at)) ? Number(at) : at)

const placedByNumbers = (o: PlacedObject): PlacedObject => (typeof o.x === "string" || typeof o.y === "string" ? { ...o, x: asNumber(o.x), y: asNumber(o.y) } : o)

export function upgraded(saved: SavedSchematic | Schematic): Upgrade {
  const from = versionOf(saved)
  if (from > SCHEMATIC_VERSION) throw new NewerSchematicError(from)
  if (from === SCHEMATIC_VERSION) return { doc: withLibrary(saved.library, () => inNormalForm(saved as Schematic)), notes: [], rewired: [], setOut: [] }
  const { objects, savedAs } = eachWithItsOwnId(saved.objects.map(placedByNumbers))
  const result = upgradedFromBefore(endsOnThePartWithThePin({ ...saved, version: from, objects, parts: saved.parts ?? {} } as SavedSchematic, savedAs), from)
  if (!savedAs.size) return result
  return { ...result, doc: { ...result.doc, objects: result.doc.objects.map((o) => (savedAs.has(o.id) ? { ...o, id: savedAs.get(o.id)! } : o)) } }
}

function upgradedFromLegacy(saved: SavedSchematic, from: number): { doc: Schematic; notes: string[]; saved: SavedNets } {
  return underFormerParts(saved.objects, () => {
    const doc = from >= FIRST_WITH_THE_RETIRED_PINS ? retiredPinContactsAsWires(saved as LegacySchematic) : (saved as LegacySchematic)
    const legacy = legacyUpgraded(doc)
    const unplugged = retiredPinsInLegacy(legacy.doc)
    const frozen = wiresAsSegments(unplugged.doc)
    return { doc: frozen.doc, notes: [...contactsOfEarlierReleases(doc.objects), ...legacy.notes, ...unplugged.notes, ...frozen.notes], saved: netsAsSaved(doc, from) }
  })
}

function upgradedFromBefore(doc: SavedSchematic, from: number): Upgrade {
  return withLibrary(doc.library, () => {
    const isLegacy = from < SEGMENTS_VERSION
    const { doc: drawn, notes, saved } = isLegacy ? upgradedFromLegacy(doc, from) : { doc: doc as Schematic, notes: [], saved: netsAsSaved(doc, from) }
    const setOut: string[] = []
    let now = drawn
    for (const step of isLegacy ? stepsAfterFreezing : segmentSteps.slice(from - SEGMENTS_VERSION)) {
      const next = step(now)
      now = next.doc
      notes.push(...next.notes)
      setOut.push(...(next.setOut ?? []))
    }
    const current = stamped(inNormalForm(now))
    return { doc: current, notes, rewired: rewiredParts(saved, current, doc.objects), setOut }
  })
}

const BEFORE_VERSIONS = 2

export const upgradedFrom = (doc: SavedSchematic | Schematic, version: number | undefined): Upgrade => upgraded({ ...doc, version: version ?? (drawnAsSegments(doc.wires) ? SEGMENTS_VERSION : BEFORE_VERSIONS) } as SavedSchematic)

const OPEN746 = "open746i-c"
const LCD7 = "lcd7-f"
const FFC_LINES = Array.from({ length: 40 }, (_, i) => i + 1)

const boardName = (board: PlacedObject) => board.props?.ref || "Open746I-C"

const STRIP_PIN = /^P(18|19|20|21)-\d+$/

const wiredToTheStrips = (doc: LegacySchematic, boards: readonly PlacedObject[]) =>
  doc.wires.some((w) => [w.from, w.to].some((end) => STRIP_PIN.test(end.pin) && boards.some((b) => b.id === end.object)))

function open746HeadersAsOnTheBoard(doc: LegacySchematic): LegacyUpgrade {
  const boards = doc.objects.filter((o) => o.def === OPEN746)
  const def = getDef(OPEN746)
  if (!boards.length || !def || wiredToTheStrips(doc, boards)) return { doc, notes: [] }
  const moved = new Map<string, string[]>()
  const renumbered = (end: PinRef): PinRef => {
    const now = boards.some((b) => b.id === end.object) ? RENUMBERED_SINCE_1_28.get(end.pin) : undefined
    if (!now) return end
    moved.set(end.object, [...(moved.get(end.object) ?? []), end.pin])
    return { ...end, pin: now }
  }
  const wires = doc.wires.map((w): LegacyWire => {
    const from = renumbered(w.from)
    const to = renumbered(w.to)
    return from === w.from && to === w.to ? w : { ...w, from, to }
  })
  const objects = doc.objects.map((o) => (o.def === LCD7 ? redockedOnP15(o, boards, def) : o))
  const notes = boards.flatMap((board) => [...renumberingNote(board, moved.get(board.id)), ...solderedJmp1Note(doc, board)])
  return { doc: { ...doc, objects, wires }, notes }
}

function renumberingNote(board: PlacedObject, ends: readonly string[] | undefined): string[] {
  if (!ends?.length) return []
  const headers = [...new Set(ends.map((pin) => pin.split("-")[0]))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
  return [`${boardName(board)}: ${ends.length} wire ${ends.length === 1 ? "end" : "ends"} on ${headers.join(", ")} moved to keep the same signals, now that these pins are numbered as on the board itself.`]
}

function solderedJmp1Note(doc: LegacySchematic, board: PlacedObject): string[] {
  if (doc.parts?.[partKey(board.id, "JMP1")]?.on !== false) return []
  return [`${boardName(board)}: JMP1 was open in this project. On the board it is a 0 Ω resistor soldered in place, not a jumper, so the SD card detect on P6-9 now always reaches PC13.`]
}

function p15LineIn1_28(board: PlacedObject, def: ComponentDef, line: number): Point | null {
  const pin = getPin(def, `P15-${line}`)
  if (!pin) return null
  const { width, height, p15Line1 } = BOARD_IN_1_28
  const cell = { x: p15Line1.x + ((line - 1) % 20), y: p15Line1.y + (line > 20 ? 1 : 0) }
  const at = orientPin({ ...pin, ...cell }, { ...def, width, height }, orientationOf(board))
  return { x: board.x + at.x * GRID, y: board.y + at.y * GRID }
}

const samePoint = (a: Point | null, b: Point | null) => !!a && !!b && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5

const dockedIn1_28 = (lcd: PlacedObject, board: PlacedObject, def: ComponentDef) =>
  FFC_LINES.every((line) => samePoint(pinPoint(lcd, String(line), GRID), p15LineIn1_28(board, def, line)))

function redockedOnP15(lcd: PlacedObject, boards: readonly PlacedObject[], def: ComponentDef): PlacedObject {
  const board = boards.find((b) => dockedIn1_28(lcd, b, def))
  const was = board && p15LineIn1_28(board, def, 1)
  const now = board && pinPoint(board, "P15-1", GRID)
  if (!was || !now) return lcd
  return { ...lcd, x: lcd.x + now.x - was.x, y: lcd.y + now.y - was.y }
}
