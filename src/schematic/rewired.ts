import { isJunction } from "./freeze"
import { GRID, objectPins } from "./geometry"
import { underFormerParts } from "./migrate-boards"
import { netsBeforeTheLattice } from "./migrate-lattice"
import { retiredPinKeys, wiresFollowingMovedPins } from "./migrate-pins"
import { netsOfLegacyWires } from "./migrate-wires"
import { pinsOf } from "./pin-index"
import { differenceOf, netsIn, type Net } from "./topology"
import type { LegacySchematic, PinDef, PlacedObject, Schematic } from "./types"
import { nameOf, refOf } from "./upgrade-names"
import { normalise } from "./wires/normal-form"
import { seededIds } from "./wires/segment"

export type SavedNets = { readonly nets: readonly Net[]; readonly retired: ReadonlySet<string>; readonly drawn: boolean }

const LOOSE_WIRES = "loose wires"

const isConnected = ({ kind }: Pick<PinDef, "kind">) => kind !== "nc"

export function netsOfSegments(saved: Schematic, beforeItsPinsMoved: boolean): SavedNets {
  return underFormerParts(saved.objects, () => {
    const { objects, wires } = beforeItsPinsMoved ? wiresFollowingMovedPins(saved) : saved
    const pins = pinsOf(objects)
    const ids = wires.map((w) => w.id)
    return { nets: netsIn(normalise(wires, pins, undefined, seededIds(ids, new Set(ids))), pins), retired: new Set(retiredPinKeys(objects)), drawn: true }
  })
}

export function netsOfPinToPinWires(doc: LegacySchematic, onTheLattice: boolean): SavedNets {
  const netOf = onTheLattice ? netsOfLegacyWires(doc, isConnected) : netsBeforeTheLattice(doc)
  const retired = new Set(retiredPinKeys(doc.objects))
  const nets = new Map<string, string[]>()
  const parts = doc.objects.filter((o) => !isJunction(o))
  for (const key of new Set([...parts.flatMap((o) => objectPins(o, GRID).map((p) => p.key)), ...retired])) {
    const net = nets.get(netOf(key))
    if (net) net.push(key)
    else nets.set(netOf(key), [key])
  }
  return { nets: [...nets.values()].map((pins) => ({ pins, wires: [], openEnds: [] })), retired, drawn: false }
}

const joinedOnly = (nets: readonly Net[]) => nets.map(({ pins }): Net => ({ pins, wires: [], openEnds: [] }))

const deadPins = (objects: readonly PlacedObject[]) => pinsOf(objects).filter((p) => !isConnected(p)).map((p) => p.key)

export function rewiredParts({ nets, retired, drawn }: SavedNets, doc: Schematic, savedObjects: readonly PlacedObject[]): string[] {
  const pins = pinsOf(doc.objects)
  const now = netsIn(doc.wires, pins)
  const ignored = new Set([...retired, ...deadPins(doc.objects), ...underFormerParts(savedObjects, () => deadPins(savedObjects))])
  const difference = differenceOf(nets, drawn ? now : joinedOnly(now), ignored)
  const byId = new Map([...savedObjects, ...doc.objects].map((o) => [o.id, o]))
  const names = new Set([...difference.pins].flatMap((key) => (byId.has(refOf(key).object) ? [nameOf(byId.get(refOf(key).object)!)] : [])))
  return [...[...names].sort(), ...(difference.loose ? [LOOSE_WIRES] : [])]
}
