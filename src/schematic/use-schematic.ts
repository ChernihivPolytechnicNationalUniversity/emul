import * as React from "react"
import { isOptLevel, type SourceFile } from "emul-shared/source"
import { isNetlist } from "emul-shared/hdl"
import { normalizeFiles } from "@/project/files"
import { normalizeDebug } from "@/debug/saved"
import { GRID, objectPins, snap, type FlipAxis, type Point, type Rect, type Turn } from "./geometry"
import { freeSpot, placementCheck, wireCheck, type PlacementScene } from "./placement"
import { getDef, withLibrary } from "./registry"
import { migrated, SCHEMATIC_VERSION, SEGMENTS_VERSION, upgradedFrom, type SavedSchematic } from "./migrate"
import {
  emptySchematic,
  MAX_BUSES,
  MAX_TAPS,
  partKey,
  type ComponentDef,
  type PartState,
  type PlacedObject,
  type Schematic,
  type BoardDebug,
  type HdlModule,
  type SavedBus,
} from "./types"
import { isHdlDef } from "./hdl"
import type { WireColorKey } from "./wire-colors"
import { clipOf, moved, inNormalForm, placedObject, recoloured, removed, wiringOf, withModule, withSegments } from "./wire-edits"
import { flippedAlone, flippedWithWires, turnedAlone, TurnRun, variantSwapped, wiredPins, type Landed } from "./rubber-band"
import { variantChoices } from "./families"
import { drawnTo, isRefusal, type DrawEnd, type Drawing, type DrawRefusal, type Near } from "./wire-draw"
import { junctionAt, type JunctionRefusal } from "./junction-tool"
import { carriedSelection, inRect, pressesGoOn, type SelectionWiring, type TurnPresses } from "./wire-select"
import { withFieldMoved, type FieldKey } from "./fields"
import type { SpatialIndex } from "./spatial"
import { WireGraph } from "./wires/graph"
import { reroutedRuns, type RerouteRefusal } from "./wires/router"
import type { WireSegment } from "./wires/segment"
import { checkedNetwork, DEFAULT_NETWORK, type NetDoc } from "@/net/doc"
import { documentPins, editedObjects } from "./pin-index"
import { bodyRefusal, type BodyRefusal } from "./body-crossing"

/** A board as a file brings it: its project, build options and debugger settings re-checked. */
function checked(saved: PlacedObject): PlacedObject {
  const o = migrated(saved)
  if (!o.project && !o.build && !o.debug) return o
  const { project, build, debug, ...rest } = o
  const opt = build?.opt
  const repaired = normalizeDebug(debug)
  return { ...rest, ...(project && { project: normalizeFiles(project) }), ...(isOptLevel(opt) && { build: { opt } }), ...(repaired && { debug: repaired }) }
}

function checkedLibrary(library: unknown): HdlModule[] | undefined {
  if (!Array.isArray(library)) return undefined
  const modules = library.filter(
    (m): m is HdlModule => !!m && typeof m.id === "string" && isHdlDef(m.id) && typeof m.name === "string" && Array.isArray(m.files),
  )
  return modules.length
    ? modules.map((m) => {
        const { netlist, built, builtFrom, ...rest } = m
        const valid = isNetlist(netlist) && typeof built === "string"
        return { ...rest, files: normalizeFiles(m.files), ...(valid && { netlist, built, builtFrom }) }
      })
    : undefined
}

const PROTOCOLS = new Set(["i2c", "spi", "onewire"])
const ROLES = new Set(["sda", "scl", "sck", "mosi", "miso", "cs", "dq"])

/**
 * Watched buses as a document brings them: an entry with no id or a protocol this build does not
 * know is dropped, a second entry with an id already seen too (two peers raced), pins are strings
 * and bounded. The decoder and the options are checked where they are used (`resolveBus`), which
 * knows the defaults.
 */
export function checkedBuses(buses: unknown): SavedBus[] | undefined {
  if (!Array.isArray(buses)) return undefined
  const seen = new Set<string>()
  const out: SavedBus[] = []
  for (const b of buses) {
    if (out.length >= MAX_BUSES) break
    if (!b || typeof b !== "object" || typeof b.id !== "string" || !b.id || seen.has(b.id) || !PROTOCOLS.has(b.protocol)) continue
    seen.add(b.id)
    const taps: SavedBus["taps"] = {}
    for (const [role, list] of Object.entries((b.taps ?? {}) as Record<string, unknown>)) {
      if (!ROLES.has(role) || !Array.isArray(list)) continue
      const pins = list.filter((k): k is string => typeof k === "string").slice(0, MAX_TAPS)
      if (pins.length) taps[role as keyof SavedBus["taps"]] = pins
    }
    const o = (b.options ?? {}) as Partial<SavedBus["options"]>
    out.push({
      id: b.id,
      name: typeof b.name === "string" && b.name ? b.name.slice(0, 32) : b.id.slice(0, 8),
      protocol: b.protocol,
      taps,
      stack: typeof b.stack === "string" ? b.stack : "auto",
      options: {
        cpol: o.cpol === 1 ? 1 : 0,
        cpha: o.cpha === 1 ? 1 : 0,
        spiBits: Number.isInteger(o.spiBits) && o.spiBits! >= 4 && o.spiBits! <= 32 ? o.spiBits! : 8,
        lsbFirst: o.lsbFirst === true,
        csActiveHigh: o.csActiveHigh === true,
      },
      color: typeof b.color === "string" && /^#[0-9a-f]{3,8}$/i.test(b.color) ? b.color : "#d946ef",
    })
  }
  return out.length ? out : undefined
}

/** A document as a file or a peer brings it: the boards, the HDL library and the watched buses re-checked. */
function checkedDoc(next: Schematic): Schematic {
  const { library, buses, network, ...rest } = next
  const modules = checkedLibrary(library)
  const watched = checkedBuses(buses)
  const net = checkedNetwork(network)
  return { ...rest, objects: next.objects.map(checked), ...(modules && { library: modules }), ...(watched && { buses: watched }), ...(net && { network: net }) }
}

/** Next free designator with this prefix among `objects`. */
function nextRef(objects: readonly PlacedObject[], prefix: string): string {
  const used = new Set(objects.map((o) => o.props?.ref))
  let n = 1
  while (used.has(`${prefix}${n}`)) n++
  return `${prefix}${n}`
}

/** Undo depth; enough for a long session without keeping every drag frame forever. */
const HISTORY_LIMIT = 100

type History = { past: Schematic[]; present: Schematic; future: Schematic[]; edits: number }

/** A history entry made present again, carrying over what is live now (parts, projects, build and debugger settings). */
function keepLive(target: Schematic, current: Schematic): Schematic {
  const live = new Map(current.objects.map((o) => [o.id, o]))
  return {
    ...target,
    parts: current.parts,
    library: current.library,
    buses: current.buses,
    network: current.network,
    objects: target.objects.map((o) => {
      const now = live.get(o.id)
      if (!now || (now.project === o.project && now.build === o.build && now.debug === o.debug)) return o
      return { ...o, project: now.project, build: now.build, debug: now.debug }
    }),
  }
}

/** What copy puts on the clipboard: the picked objects, the wires among them, their part state. */
export type Clip = Pick<Schematic, "objects" | "wires" | "parts">

export const clipOnTheLattice = (clip: Clip): Clip => ({ ...clip, objects: clip.objects.map(migrated) })

export type ClipIn = { clip: Clip; notes: string[] }

type SavedClip = { objects: PlacedObject[]; wires?: unknown[]; segments?: WireSegment[]; parts?: Record<string, PartState> }

export function clipOfThisVersion(saved: SavedClip, version: number | undefined): ClipIn | null {
  const parts = saved.parts ?? {}
  if (version !== undefined && version > SCHEMATIC_VERSION) return null
  if (version === SCHEMATIC_VERSION) {
    try {
      return { clip: inNormalForm({ objects: saved.objects, wires: saved.segments ?? [], parts }), notes: [] }
    } catch {
      return null
    }
  }
  const wires = saved.segments && version !== undefined && version >= SEGMENTS_VERSION ? saved.segments : (saved.wires ?? [])
  const { doc, notes } = upgradedFrom({ objects: saved.objects, wires, parts } as SavedSchematic, version)
  return { clip: { objects: doc.objects, wires: doc.wires, parts: doc.parts }, notes }
}

export const clipboardText = (clip: Clip) => JSON.stringify({ emul: { objects: clip.objects, wires: [], segments: clip.wires, parts: clip.parts }, version: SCHEMATIC_VERSION })

function savedClipOf(text: string | undefined): { emul: SavedClip; version: number | undefined } | null {
  let parsed: { emul?: SavedClip; version?: unknown } | null = null
  try {
    parsed = text ? (JSON.parse(text) as { emul?: SavedClip; version?: unknown }) : null
  } catch {
    return null
  }
  if (!parsed?.emul || !Array.isArray(parsed.emul.objects)) return null
  return { emul: parsed.emul, version: typeof parsed.version === "number" ? parsed.version : undefined }
}

export const clipboardDefIds = (text: string | undefined): string[] => savedClipOf(text)?.emul.objects.map((o) => o.def) ?? []

export function clipFromClipboard(text: string | undefined): ClipIn | null {
  const saved = savedClipOf(text)
  return saved && clipOfThisVersion(saved.emul, saved.version)
}

const PASTE_REACH = 24

export function pasteLanding(scene: PlacementScene, saved: Clip, offset: Point, wiresClear?: (clip: Clip, at: Point) => boolean): { clip: Clip; at: Point; clear: boolean } {
  const clip = clipOnTheLattice(saved)
  const objects = clip.objects.map((o) => ({ ...o, id: `paste:${o.id}` }))
  if (bodyRefusal(emptySchematic(), clip)) return { clip, at: offset, clear: false }
  const base: Schematic = { objects: [...scene.objects], wires: scene.routes.flatMap((r) => r.pts.slice(1).map((b, i) => ({ id: `${r.id}:${i}`, a: r.pts[i], b }))), parts: {} }
  const clearAt = (at: Point) => {
    const shifted = (p: Point) => ({ x: p.x + at.x, y: p.y + at.y })
    const after = { ...base, objects: [...base.objects, ...objects.map((o) => ({ ...o, ...shifted(o) }))], wires: [...base.wires, ...clip.wires.map((s) => ({ ...s, a: shifted(s.a), b: shifted(s.b) }))] }
    return (!wiresClear || !clip.wires.length || wiresClear(clip, at)) && !bodyRefusal(base, after)
  }
  const at = freeSpot(scene, objects, offset, false)
  if (clearAt(at)) return { clip, at, clear: true }
  const bodies = placementCheck(scene, objects)
  const covers = wireCheck(scene, objects, false)
  for (let ring = 1; ring <= PASTE_REACH; ring++) {
    const around: Point[] = []
    for (let dx = -ring; dx <= ring; dx++)
      for (let dy = -ring; dy <= ring; dy++) if (Math.max(Math.abs(dx), Math.abs(dy)) === ring) around.push({ x: at.x + dx * scene.grid, y: at.y + dy * scene.grid })
    around.sort((p, q) => Math.hypot(p.x - at.x, p.y - at.y) - Math.hypot(q.x - at.x, q.y - at.y))
    const found = around.find((p) => !bodies(p.x, p.y) && !covers(p.x, p.y) && clearAt(p))
    if (found) return { clip, at: found, clear: true }
  }
  return { clip, at, clear: false }
}

export function pastedInto(doc: Schematic, clip: Clip, dx: number, dy: number, idOf: (old: string) => string, newId: () => string, onRefused?: (refusal: BodyRefusal) => void): Schematic {
  const ids = new Map(clip.objects.map((o) => [o.id, idOf(o.id)]))
  const objects = [...doc.objects]
  const added: PlacedObject[] = []
  for (const o of clipOnTheLattice(clip).objects) {
    const def = getDef(o.def)
    const next: PlacedObject = { ...o, id: ids.get(o.id)!, x: o.x + dx, y: o.y + dy }
    if (def?.prefix) next.props = { ...o.props, ref: nextRef(objects, def.prefix) }
    if (def?.noCopy?.length && next.props) next.props = Object.fromEntries(Object.entries(next.props).filter(([k]) => !def.noCopy!.includes(k)))
    objects.push(next)
    added.push(next)
  }
  const wires = clip.wires.map((s) => ({ ...s, id: newId(), a: { x: s.a.x + dx, y: s.a.y + dy }, b: { x: s.b.x + dx, y: s.b.y + dy } }))
  const parts = { ...doc.parts }
  for (const [k, v] of Object.entries(clip.parts)) {
    const [object, part] = k.split(":")
    const id = ids.get(object)
    if (id) parts[partKey(id, part)] = v
  }
  const points = added.flatMap((o) => objectPins(o, GRID).map((p) => p.point))
  const result = withSegments({ ...doc, objects, parts }, wires, [], points, newId)
  const refused = bodyRefusal(doc, result)
  if (!refused) return result
  onRefused?.(refused)
  return doc
}

/** Schematic document plus selection and undo history. All coordinates are world px. */
export function useSchematic(grid: number) {
  const [history, setHistory] = React.useState<History>(() => ({ past: [], present: emptySchematic(), future: [], edits: 0 }))
  const doc = history.present
  const [graph] = React.useState(() => new WireGraph())
  const { objects: docObjects, wires: docWires, library: docLibrary } = doc
  const wiring = React.useMemo(() => wiringOf(graph, { objects: docObjects, wires: docWires, library: docLibrary }), [graph, docObjects, docWires, docLibrary])
  const wiringNow = React.useRef(wiring)
  React.useLayoutEffect(() => {
    wiringNow.current = wiring
  }, [wiring])
  const [selectedObjects, setSelectedObjects] = React.useState<ReadonlySet<string>>(() => new Set())
  const [selectedWireIds, setSelectedWires] = React.useState<ReadonlySet<string>>(() => new Set())
  const [selectionOf, setSelectionOf] = React.useState<SelectionWiring>(wiring)
  let selectedWires = selectedWireIds
  if (selectionOf !== wiring) {
    selectedWires = carriedSelection(selectedWireIds, selectionOf, wiring)
    setSelectedWires(selectedWires)
    setSelectionOf(wiring)
  }
  const edits = history.edits
  const turning = React.useRef<(TurnPresses & { run: TurnRun }) | null>(null)

  const setDoc = React.useCallback(
    (fn: (d: Schematic) => Schematic, opts: { silent?: boolean } = {}) => {
      setHistory((h) => {
        const present = fn(h.present)
        if (present === h.present) return h
        if (opts.silent) return { ...h, present }
        return { past: [...h.past.slice(1 - HISTORY_LIMIT), h.present], present, future: [], edits: h.edits + 1 }
      })
    },
    [],
  )

  const commitFrom = React.useCallback((base: Schematic, next: Schematic) => setDoc((d) => (d === base ? next : d)), [setDoc])

  /** Selection survives undo only for things that still exist. */
  const pruneSelection = React.useCallback((d: Schematic) => {
    const objects = new Set(d.objects.map((o) => o.id))
    setSelectedObjects((s) => new Set([...s].filter((id) => objects.has(id))))
  }, [])

  // Part state and firmware projects are live rather than edits: they are not undone, so
  // stepping through history keeps whatever the switches are set to and the code as typed.
  const undo = React.useCallback(() => {
    setHistory((h) => {
      const prev = h.past.at(-1)
      if (!prev) return h
      const present = keepLive(prev, h.present)
      pruneSelection(present)
      return { past: h.past.slice(0, -1), present, future: [h.present, ...h.future], edits: h.edits + 1 }
    })
  }, [pruneSelection])

  const redo = React.useCallback(() => {
    setHistory((h) => {
      const next = h.future[0]
      if (!next) return h
      const present = keepLive(next, h.present)
      pruneSelection(present)
      return { past: [...h.past, h.present], present, future: h.future.slice(1), edits: h.edits + 1 }
    })
  }, [pruneSelection])

  const canUndo = history.past.length > 0
  const canRedo = history.future.length > 0

  /** Place a component centered at a world point, snapped to the grid. */
  const add = React.useCallback(
    (defId: string, center: Point, options: { suppressSplice?: boolean; onRefused?: (refusal: BodyRefusal) => void } = {}) => {
      const def = getDef(defId)
      if (!def) return
      const x = snap(center.x - (def.width * grid) / 2, grid)
      const y = snap(center.y - (def.height * grid) / 2, grid)
      const probe: PlacedObject = { id: crypto.randomUUID(), def: defId, x, y, ...(def.prefix && { props: { ref: nextRef(doc.objects, def.prefix) } }) }
      const scene = { objects: doc.objects, routes: doc.wires.map((s) => ({ id: s.id, pts: [s.a, s.b], owner: [] })), grid }
      const splice = !options.suppressSplice
      const clear = wireCheck(scene, [probe], splice)(0, 0) ? freeSpot(scene, [probe], { x: 0, y: 0 }, splice) : { x: 0, y: 0 }
      const obj = { ...probe, x: x + clear.x, y: y + clear.y }
      const next = placedObject(doc, obj, undefined, options)
      if (next === doc) return
      setDoc((d) => d === doc ? next : placedObject(d, obj, undefined, options))
      setSelectedObjects(new Set([obj.id]))
      setSelectedWires(new Set())
      return obj
    },
    [doc, grid, setDoc],
  )

  const remove = React.useCallback((objects: ReadonlySet<string>, wires: ReadonlySet<string>) => {
    setDoc((d) => removed(d, objects, wires))
    setSelectedObjects((s) => new Set([...s].filter((id) => !objects.has(id))))
    setSelectedWires((s) => new Set([...s].filter((id) => !wires.has(id))))
  }, [setDoc])

  const removeSelected = React.useCallback(
    () => remove(selectedObjects, selectedWires),
    [remove, selectedObjects, selectedWires],
  )

  const clear = React.useCallback(() => {
    setDoc(emptySchematic)
    setSelectedObjects(new Set())
    setSelectedWires(new Set())
  }, [setDoc])

  const replace = React.useCallback(
    (next: Schematic) => {
      setDoc(() => withLibrary(next.library, () => inNormalForm(checkedDoc(next))), { silent: true })
      const objects = new Set(next.objects.map((o) => o.id))
      setSelectedObjects((s) => ([...s].every((id) => objects.has(id)) ? s : new Set([...s].filter((id) => objects.has(id)))))
    },
    [setDoc],
  )

  /** Replace the whole document (loading an example or a file; the boards' projects, build options and debugger settings are re-checked). */
  const load = React.useCallback((next: Schematic) => {
    setHistory((h) => ({ past: [], present: checkedDoc(next), future: [], edits: h.edits }))
    setSelectedObjects(new Set())
    setSelectedWires(new Set())
  }, [])

  const selectObject = React.useCallback((id: string, toggle = false) => {
    setSelectedWires(new Set())
    setSelectedObjects((s) => {
      if (!toggle) return s.has(id) ? s : new Set([id])
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const selectWires = React.useCallback((ids: readonly string[], toggle = false) => {
    setSelectedObjects(new Set())
    setSelectedWires((s) => {
      if (!toggle) return ids.every((id) => s.has(id)) && s.size === ids.length ? s : new Set(ids)
      const next = new Set(s)
      const all = ids.every((id) => next.has(id))
      for (const id of ids) {
        if (all) next.delete(id)
        else next.add(id)
      }
      return next
    })
  }, [])

  const selectAll = React.useCallback(() => {
    setSelectedObjects(new Set(doc.objects.map((o) => o.id)))
    setSelectedWires(new Set(doc.wires.map((w) => w.id)))
  }, [doc])

  const deselectAll = React.useCallback(() => {
    setSelectedObjects(new Set())
    setSelectedWires(new Set())
  }, [])

  const selectInRect = React.useCallback(
    (rect: Rect | null) => {
      if (!rect) return
      const picked = inRect(doc, rect, grid)
      setSelectedObjects(new Set(picked.objects))
      setSelectedWires(new Set(picked.wires))
    },
    [doc, grid],
  )

  const moveTo = React.useCallback(
    (from: ReadonlyMap<string, Point>, dx: number, dy: number) => {
      const sdx = snap(dx, grid)
      const sdy = snap(dy, grid)
      setDoc((d) => moved(d, from, sdx, sdy, undefined, wiringNow.current))
    },
    [grid, setDoc],
  )

  /** Merge props into an object (ref, value, …). */
  const setProps = React.useCallback((id: string, patch: Record<string, string>) => {
    setDoc((d) => ({
      ...d,
      objects: d.objects.map((o) => (o.id === id ? { ...o, props: { ...o.props, ...patch } } : o)),
    }))
  }, [setDoc])

  const attachImage = React.useCallback((id: string, from: string, to: string) => {
    setHistory((h) => {
      const swapped = new Map<PlacedObject, PlacedObject>()
      const swap = (o: PlacedObject) => {
        if (o.id !== id || o.props?.firmwareData !== from) return o
        const had = swapped.get(o)
        if (had) return had
        const next = { ...o, props: { ...o.props, firmwareData: to, firmwareDebug: "" } }
        swapped.set(o, next)
        return next
      }
      const within = (d: Schematic) => (d.objects.some((o) => swap(o) !== o) ? { ...d, objects: d.objects.map(swap) } : d)
      return { ...h, past: h.past.map(within), present: within(h.present), future: h.future.map(within) }
    })
  }, [])

  const moveField = React.useCallback((id: string, key: FieldKey, dx: number, dy: number) => {
    setDoc((d) => {
      const index = documentPins(d.objects)
      const object = index.objects.get(id)
      if (!object) return d
      const moved = withFieldMoved(object, key, dx, dy, grid)
      if (moved === object) return d
      const objects = d.objects.slice()
      objects[index.rank(object)] = moved
      return { ...d, objects: editedObjects(d.objects, objects, [id]) }
    })
  }, [setDoc, grid])

  /**
   * Swap a part for another variant of its family. The variants share their pins, so the wires
   * stay; props the new variant has no use for, or a choice it does not offer, are dropped.
   */
  const setVariant = React.useCallback((id: string, defId: string) => {
    const next = getDef(defId)
    const object = doc.objects.find((o) => o.id === id)
    if (!next || !object || object.def === defId) return
    const rewires = variantChoices(object.def).find((c) => c.id === defId)?.rewires ?? true
    commitFrom(doc, variantSwapped(doc, wiring, id, defId, keptProps(object.props, getDef(object.def), next), rewires))
  }, [doc, wiring, commitFrom])

  const wiredPinsOf = React.useCallback((id: string) => wiredPins(doc, wiring, id), [doc, wiring])

  /** Replace a board's firmware sources; typing is not an undo step (see `undo`). */
  const setProject = React.useCallback((id: string, files: SourceFile[], expected?: SourceFile[]) => {
    const replace = (o: PlacedObject) => o.id === id && (expected === undefined || o.project === expected)
    setDoc((d) => ({ ...d, objects: d.objects.map((o) => (replace(o) ? { ...o, project: files } : o)) }), { silent: true })
  }, [setDoc])

  /** A board's build options; not an undo step. */
  const setBuild = React.useCallback((id: string, build: NonNullable<PlacedObject["build"]>) => {
    setDoc((d) => ({ ...d, objects: d.objects.map((o) => (o.id === id ? { ...o, build } : o)) }), { silent: true })
  }, [setDoc])

  /** A board's debugger settings (breakpoints, added sources, watches); not an undo step. */
  const setDebug = React.useCallback((id: string, fn: (d: BoardDebug) => BoardDebug) => {
    setDoc((d) => ({ ...d, objects: d.objects.map((o) => (o.id === id ? { ...o, debug: fn(o.debug ?? {}) } : o)) }), { silent: true })
  }, [setDoc])

  /** The watched buses (the Bus tab's setup): saved with the schematic, not an undo step (B1). */
  const setNetwork = React.useCallback(
    (fn: (network: NetDoc) => NetDoc) => {
      setDoc(
        (d) => {
          const before = d.network ?? DEFAULT_NETWORK
          const network = fn(before)
          return network === before ? d : { ...d, network }
        },
        { silent: true },
      )
    },
    [setDoc],
  )

  const setBuses = React.useCallback((fn: (buses: SavedBus[]) => SavedBus[]) => {
    setDoc(
      (d) => {
        const buses = fn(d.buses ?? [])
        if (buses === d.buses) return d
        const { buses: _old, ...rest } = d
        return buses.length ? { ...rest, buses } : rest
      },
      { silent: true },
    )
  }, [setDoc])

  const setModule = React.useCallback((module: HdlModule) => {
    setDoc((d) => withModule(d, module), { silent: true })
  }, [setDoc])

  const removeModule = React.useCallback((id: string) => {
    setDoc(
      (d) => {
        if (d.objects.some((o) => o.def === id)) return d
        const library = (d.library ?? []).filter((m) => m.id !== id)
        const { library: _old, ...rest } = d
        return library.length ? { ...rest, library } : rest
      },
      { silent: true },
    )
  }, [setDoc])

  const rotate = React.useCallback(
    (ids: ReadonlySet<string>, turn: Turn, index?: SpatialIndex, wires: ReadonlySet<string> = new Set()): Landed | null => {
      if (!ids.size && !wires.size) return null
      const objects = [...ids].sort().join("\u0000")
      const known = turning.current
      const run = known && pressesGoOn(known, objects, wires, doc, wiring) ? known.run : new TurnRun(doc, wiring, ids, index, wires)
      const landed = run.turned(turn)
      if (landed.refused) return landed
      turning.current = { objects, wires, of: wiring, run, doc: landed.doc }
      commitFrom(doc, landed.doc)
      return landed
    },
    [doc, wiring, commitFrom],
  )

  const flip = React.useCallback(
    (ids: ReadonlySet<string>, axis: FlipAxis, index?: SpatialIndex, wires: ReadonlySet<string> = new Set()): Landed | null => {
      if (!ids.size && !wires.size) return null
      const landed = flippedWithWires(doc, wiring, ids, axis, undefined, index, wires)
      if (!landed.refused) commitFrom(doc, landed.doc)
      return landed
    },
    [doc, wiring, commitFrom],
  )

  const rotateAlone = React.useCallback(
    (ids: ReadonlySet<string>, turn: Turn): Landed | null => {
      if (!ids.size) return null
      const landed = turnedAlone(doc, ids, turn)
      if (!landed.refused) commitFrom(doc, landed.doc)
      return landed
    },
    [doc, commitFrom],
  )

  const flipAlone = React.useCallback(
    (ids: ReadonlySet<string>, axis: FlipAxis): Landed | null => {
      if (!ids.size) return null
      const landed = flippedAlone(doc, ids, axis)
      if (!landed.refused) commitFrom(doc, landed.doc)
      return landed
    },
    [doc, commitFrom],
  )

  const draw = React.useCallback(
    (drawing: Drawing, target: DrawEnd, near?: Near): DrawRefusal | null => {
      const next = drawnTo(doc, wiring, drawing, target, undefined, near)
      if (isRefusal(next)) return next
      commitFrom(doc, next)
      setSelectedWires(new Set())
      return null
    },
    [doc, wiring, commitFrom],
  )

  const junction = React.useCallback(
    (at: Point): JunctionRefusal | null => {
      const next = junctionAt(doc, wiring, at)
      if ("refused" in next) return next
      commitFrom(doc, next)
      return null
    },
    [doc, wiring, commitFrom],
  )

  const land = React.useCallback((base: Schematic, landed: Landed) => commitFrom(base, landed.doc), [commitFrom])

  const setWireColors = React.useCallback(
    (entries: Iterable<readonly [string, WireColorKey | undefined]>) => {
      const next = new Map(entries)
      if (next.size === 0) return
      setDoc((d) => recoloured(d, next))
    },
    [setDoc],
  )

  const reroute = React.useCallback((): RerouteRefusal | null => {
    if (!selectedWires.size) return null
    const { doc: next, refused } = reroutedRuns(doc, selectedWires, () => crypto.randomUUID(), wiring)
    if (next === doc) return refused
    commitFrom(doc, next)
    const before = new Set(doc.wires.map((s) => s.id))
    setSelectedWires(new Set(next.wires.filter((s) => !before.has(s.id)).map((s) => s.id)))
    return refused
  }, [doc, wiring, selectedWires, commitFrom])

  const setPart = React.useCallback(
    (object: string, part: string, patch: PartState) => {
      const key = partKey(object, part)
      setDoc((d) => ({ ...d, parts: { ...d.parts, [key]: { ...d.parts[key], ...patch } } }), { silent: true })
    },
    [setDoc],
  )

  // --- clipboard ------------------------------------------------------------

  /** The selected objects with the wires that run between them, ready to paste. */
  const copySelected = React.useCallback((): Clip | null => clipOf(doc, selectedObjects, wiringNow.current, selectedWires), [doc, selectedObjects, selectedWires])

  /**
   * Add a clip's contents shifted by (dx, dy), under fresh ids and free designators, and
   * select what was added. Pasting the same clip twice yields two independent copies.
   */
  const paste = React.useCallback(
    (clip: Clip, dx: number, dy: number, onRefused?: (refusal: BodyRefusal) => void) => {
      const ids = new Map(clip.objects.map((o) => [o.id, crypto.randomUUID()]))
      const into = (d: Schematic) => pastedInto(d, clip, snap(dx, grid), snap(dy, grid), (old) => ids.get(old)!, () => crypto.randomUUID(), onRefused)
      const next = into(doc)
      if (next === doc) return false
      setDoc((d) => d === doc ? next : into(d))
      setSelectedObjects(new Set(ids.values()))
      setSelectedWires(new Set())
      return true
    },
    [doc, grid, setDoc],
  )

  return {
    doc,
    wiring,
    edits,
    selectedObjects,
    selectedWires,
    add,
    remove,
    removeSelected,
    clear,
    load,
    selectObject,
    selectWires,
    selectAll,
    deselectAll,
    selectInRect,
    moveTo,
    rotate,
    flip,
    rotateAlone,
    flipAlone,
    draw,
    junction,
    land,
    commitFrom,
    setProps,
    attachImage,
    moveField,
    setVariant,
    wiredPinsOf,
    setProject,
    setBuild,
    setDebug,
    setBuses,
    setNetwork,
    setModule,
    removeModule,
    setWireColors,
    reroute,
    setPart,
    replace,
    undo,
    redo,
    canUndo,
    canRedo,
    copySelected,
    paste,
  }
}

/**
 * The props a part keeps when it becomes `to`: its designator, its firmware if `to` runs one, a
 * choice `to` offers too, and a value typed into a setting both variants start alike (a gain, not
 * a part number). The rest falls back to `to`'s defaults.
 */
export function keptProps(props: Record<string, string> | undefined, from: ComponentDef | undefined, to: ComponentDef): Record<string, string> | undefined {
  if (!props) return props
  const kept: Record<string, string> = {}
  for (const [key, value] of Object.entries(props)) {
    const field = to.fields?.find((f) => f.key === key)
    const same = field && (field.type === "select" ? field.options.some((o) => o.value === value) : from?.defaults?.[key] === to.defaults?.[key])
    if (key === "ref" || (to.chip !== undefined && key.startsWith("firmware")) || same) kept[key] = value
  }
  return kept
}
