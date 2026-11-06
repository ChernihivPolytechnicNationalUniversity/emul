import * as React from "react"
import { isOptLevel, type SourceFile } from "emul-shared/source"
import { isNetlist } from "emul-shared/hdl"
import { normalizeFiles } from "@/project/files"
import { normalizeDebug } from "@/debug/saved"
import { intersects, objectRect, snap, type FlipAxis, type Point, type Rect } from "./geometry"
import { flipSelection, rotateSelection } from "./orient"
import { getDef } from "./registry"
import { migrated } from "./migrate"
import {
  emptySchematic,
  MAX_BUSES,
  MAX_TAPS,
  partKey,
  type ComponentDef,
  type PartState,
  type PinRef,
  type PlacedObject,
  type Schematic,
  type BoardDebug,
  type HdlModule,
  type SavedBus,
  type Wire,
} from "./types"
import { isHdlDef } from "./hdl"
import type { WireColorKey } from "./wire-colors"
import { connectPins, tapWireAt } from "./wiring"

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
  const { library, buses, ...rest } = next
  const modules = checkedLibrary(library)
  const watched = checkedBuses(buses)
  return { ...rest, objects: next.objects.map(checked), ...(modules && { library: modules }), ...(watched && { buses: watched }) }
}

function recolor(w: Wire, color: WireColorKey | undefined): Wire {
  const { color: _previous, ...rest } = w
  return color ? { ...rest, color } : rest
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

type History = { past: Schematic[]; present: Schematic; future: Schematic[] }

/** A history entry made present again, carrying over what is live now (parts, projects, build and debugger settings). */
function keepLive(target: Schematic, current: Schematic): Schematic {
  const live = new Map(current.objects.map((o) => [o.id, o]))
  return {
    ...target,
    parts: current.parts,
    library: current.library,
    buses: current.buses,
    objects: target.objects.map((o) => {
      const now = live.get(o.id)
      if (!now || (now.project === o.project && now.build === o.build && now.debug === o.debug)) return o
      return { ...o, project: now.project, build: now.build, debug: now.debug }
    }),
  }
}

/** What copy puts on the clipboard: the picked objects, the wires among them, their part state. */
export type Clip = Pick<Schematic, "objects" | "wires" | "parts">

/** Schematic document plus selection and undo history. All coordinates are world px. */
export function useSchematic(grid: number) {
  const [history, setHistory] = React.useState<History>(() => ({ past: [], present: emptySchematic(), future: [] }))
  const doc = history.present
  const [selectedObjects, setSelectedObjects] = React.useState<ReadonlySet<string>>(() => new Set())
  const [selectedWires, setSelectedWires] = React.useState<ReadonlySet<string>>(() => new Set())

  const setDoc = React.useCallback(
    (fn: (d: Schematic) => Schematic, opts: { silent?: boolean } = {}) => {
      setHistory((h) => {
        const present = fn(h.present)
        if (present === h.present) return h
        if (opts.silent) return { ...h, present }
        return { past: [...h.past.slice(1 - HISTORY_LIMIT), h.present], present, future: [] }
      })
    },
    [],
  )

  /** Selection survives undo only for things that still exist. */
  const pruneSelection = React.useCallback((d: Schematic) => {
    const objects = new Set(d.objects.map((o) => o.id))
    const wires = new Set(d.wires.map((w) => w.id))
    setSelectedObjects((s) => new Set([...s].filter((id) => objects.has(id))))
    setSelectedWires((s) => new Set([...s].filter((id) => wires.has(id))))
  }, [])

  // Part state and firmware projects are live rather than edits: they are not undone, so
  // stepping through history keeps whatever the switches are set to and the code as typed.
  const undo = React.useCallback(() => {
    setHistory((h) => {
      const prev = h.past.at(-1)
      if (!prev) return h
      const present = keepLive(prev, h.present)
      pruneSelection(present)
      return { past: h.past.slice(0, -1), present, future: [h.present, ...h.future] }
    })
  }, [pruneSelection])

  const redo = React.useCallback(() => {
    setHistory((h) => {
      const next = h.future[0]
      if (!next) return h
      const present = keepLive(next, h.present)
      pruneSelection(present)
      return { past: [...h.past, h.present], present, future: h.future.slice(1) }
    })
  }, [pruneSelection])

  const canUndo = history.past.length > 0
  const canRedo = history.future.length > 0

  /** Place a component centered at a world point, snapped to the grid. */
  const add = React.useCallback(
    (defId: string, center: Point) => {
      const def = getDef(defId)
      if (!def) return
      const obj: PlacedObject = {
        id: crypto.randomUUID(),
        def: defId,
        x: snap(center.x - (def.width * grid) / 2, grid),
        y: snap(center.y - (def.height * grid) / 2, grid),
      }
      setDoc((d) => {
        if (def.prefix) obj.props = { ref: nextRef(d.objects, def.prefix) }
        return { ...d, objects: [...d.objects, obj] }
      })
      setSelectedObjects(new Set([obj.id]))
      setSelectedWires(new Set())
      return obj
    },
    [grid, setDoc],
  )

  /** Remove objects (with their wires and part state) and wires. */
  const remove = React.useCallback((objects: ReadonlySet<string>, wires: ReadonlySet<string>) => {
    setDoc((d) => ({
      ...d,
      objects: d.objects.filter((o) => !objects.has(o.id)),
      wires: d.wires.filter(
        (w) => !wires.has(w.id) && !objects.has(w.from.object) && !objects.has(w.to.object),
      ),
      parts: Object.fromEntries(
        Object.entries(d.parts).filter(([k]) => !objects.has(k.split(":")[0])),
      ),
    }))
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
      setDoc(() => checkedDoc(next), { silent: true })
      const objects = new Set(next.objects.map((o) => o.id))
      const wires = new Set(next.wires.map((w) => w.id))
      setSelectedObjects((s) => ([...s].every((id) => objects.has(id)) ? s : new Set([...s].filter((id) => objects.has(id)))))
      setSelectedWires((s) => ([...s].every((id) => wires.has(id)) ? s : new Set([...s].filter((id) => wires.has(id)))))
    },
    [setDoc],
  )

  /** Replace the whole document (loading an example or a file; the boards' projects, build options and debugger settings are re-checked). */
  const load = React.useCallback((next: Schematic) => {
    setHistory({ past: [], present: checkedDoc(next), future: [] })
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

  const selectWire = React.useCallback((id: string, toggle = false) => {
    setSelectedObjects(new Set())
    setSelectedWires((s) => {
      if (!toggle) return s.has(id) ? s : new Set([id])
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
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
      setSelectedObjects(
        new Set(doc.objects.filter((o) => intersects(objectRect(o, grid), rect)).map((o) => o.id)),
      )
      setSelectedWires(new Set())
    },
    [doc.objects, grid],
  )

  const moveTo = React.useCallback(
    (from: ReadonlyMap<string, Point>, dx: number, dy: number) => {
      const sdx = snap(dx, grid)
      const sdy = snap(dy, grid)
      setDoc((d) => ({
        ...d,
        objects: d.objects.map((o) => {
          const p = from.get(o.id)
          return p ? { ...o, x: p.x + sdx, y: p.y + sdy } : o
        }),
        // Bends of wires whose both ends move travel along.
        wires: d.wires.map((w) =>
          w.points && from.has(w.from.object) && from.has(w.to.object)
            ? { ...w, points: w.points.map((p) => ({ x: p.x + sdx, y: p.y + sdy })) }
            : w,
        ),
      }))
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

  /**
   * Swap a part for another variant of its family. The variants share their pins, so the wires
   * stay; props the new variant has no use for, or a choice it does not offer, are dropped.
   */
  const setVariant = React.useCallback((id: string, defId: string) => {
    const next = getDef(defId)
    if (!next) return
    setDoc((d) => ({
      ...d,
      objects: d.objects.map((o) => (o.id === id && o.def !== defId ? { ...o, def: defId, props: keptProps(o.props, getDef(o.def), next) } : o)),
    }))
  }, [setDoc])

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
    setDoc(
      (d) => {
        const library = d.library ?? []
        const i = library.findIndex((m) => m.id === module.id)
        return { ...d, library: i < 0 ? [...library, module] : library.map((m, k) => (k === i ? module : m)) }
      },
      { silent: true },
    )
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

  /** Rotate objects by ±45° around their centers, keeping the centre on the grid. */
  const rotate = React.useCallback(
    (ids: ReadonlySet<string>, delta: 45 | -45) => setDoc((d) => rotateSelection(d, ids, delta, grid)),
    [grid, setDoc],
  )

  const flip = React.useCallback(
    (ids: ReadonlySet<string>, axis: FlipAxis) => setDoc((d) => flipSelection(d, ids, axis, grid)),
    [grid, setDoc],
  )

  /** Connect two pins, optionally through bend points. Duplicate and self connections are ignored. */
  const addWire = React.useCallback(
    (from: PinRef, to: PinRef, points: Point[] = [], color?: WireColorKey) => {
      setDoc((d) => connectPins(d, from, to, points, color))
    },
    [setDoc],
  )

  const setWireColors = React.useCallback(
    (entries: Iterable<readonly [string, WireColorKey | undefined]>) => {
      const next = new Map(entries)
      if (next.size === 0) return
      setDoc((d) => ({
        ...d,
        wires: d.wires.map((w) => (next.has(w.id) ? recolor(w, next.get(w.id)) : w)),
      }))
    },
    [setDoc],
  )

  /**
   * Tap an existing wire at `at` (any world point near it): a junction goes in where the point
   * projects onto the wire, the wire is split through it and a new wire runs from `from` to
   * the junction. Wires join pins, so a branch off the middle of one needs a node to branch at.
   */
  const tapWire = React.useCallback(
    (wireId: string, at: Point, from: PinRef, points: Point[] = [], color?: WireColorKey) => {
      setDoc((d) => tapWireAt(d, wireId, at, from, grid, points, color))
      setSelectedWires(new Set())
    },
    [grid, setDoc],
  )

  const setWirePoints = React.useCallback(
    (id: string, points: Point[]) => {
      setDoc((d) => ({
        ...d,
        wires: d.wires.map((w) => (w.id === id ? { ...w, points: points.length ? points : undefined } : w)),
      }))
    },
    [setDoc],
  )

  const setPart = React.useCallback(
    (object: string, part: string, patch: PartState) => {
      const key = partKey(object, part)
      setDoc((d) => ({ ...d, parts: { ...d.parts, [key]: { ...d.parts[key], ...patch } } }), { silent: true })
    },
    [setDoc],
  )

  // --- clipboard ------------------------------------------------------------

  /** The selected objects with the wires that run between them, ready to paste. */
  const copySelected = React.useCallback((): Clip | null => {
    if (selectedObjects.size === 0) return null
    const objects = doc.objects.filter((o) => selectedObjects.has(o.id))
    const wires = doc.wires.filter((w) => selectedObjects.has(w.from.object) && selectedObjects.has(w.to.object))
    const parts = Object.fromEntries(Object.entries(doc.parts).filter(([k]) => selectedObjects.has(k.split(":")[0])))
    return { objects, wires, parts }
  }, [doc, selectedObjects])

  /**
   * Add a clip's contents shifted by (dx, dy), under fresh ids and free designators, and
   * select what was added. Pasting the same clip twice yields two independent copies.
   */
  const paste = React.useCallback(
    (clip: Clip, dx: number, dy: number) => {
      const ids = new Map(clip.objects.map((o) => [o.id, crypto.randomUUID()]))
      const sdx = snap(dx, grid)
      const sdy = snap(dy, grid)
      const remap = (p: PinRef): PinRef => ({ object: ids.get(p.object) ?? p.object, pin: p.pin })
      setDoc((d) => {
        const objects = [...d.objects]
        for (const o of clip.objects) {
          const def = getDef(o.def)
          const next: PlacedObject = { ...o, id: ids.get(o.id)!, x: o.x + sdx, y: o.y + sdy }
          if (def?.prefix) next.props = { ...o.props, ref: nextRef(objects, def.prefix) }
          if (def?.noCopy?.length && next.props) next.props = Object.fromEntries(Object.entries(next.props).filter(([k]) => !def.noCopy!.includes(k)))
          objects.push(next)
        }
        const wires = clip.wires
          .filter((w) => ids.has(w.from.object) && ids.has(w.to.object))
          .map((w) => ({
            ...w,
            id: crypto.randomUUID(),
            from: remap(w.from),
            to: remap(w.to),
            points: w.points?.map((p) => ({ x: p.x + sdx, y: p.y + sdy })),
          }))
        const parts = { ...d.parts }
        for (const [k, v] of Object.entries(clip.parts)) {
          const [object, part] = k.split(":")
          const id = ids.get(object)
          if (id) parts[partKey(id, part)] = v
        }
        return { ...d, objects, wires: [...d.wires, ...wires], parts }
      })
      setSelectedObjects(new Set(ids.values()))
      setSelectedWires(new Set())
    },
    [grid, setDoc],
  )

  return {
    doc,
    selectedObjects,
    selectedWires,
    add,
    remove,
    removeSelected,
    clear,
    load,
    selectObject,
    selectWire,
    selectAll,
    deselectAll,
    selectInRect,
    moveTo,
    rotate,
    flip,
    setProps,
    setVariant,
    setProject,
    setBuild,
    setDebug,
    setBuses,
    setModule,
    removeModule,
    addWire,
    tapWire,
    setWirePoints,
    setWireColors,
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
