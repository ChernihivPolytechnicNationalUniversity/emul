import { pinPoint } from "./geometry"
import { getDef, getPin } from "./registry"
import type { PlacedObject } from "./types"

/**
 * An object with props set as the inspector sets them. A size setting (`ComponentDef.resize`) is
 * no prop: it makes the object the part of that size, and the first pin both sizes share stays
 * where it was, so that a breadboard grows and shrinks from hole A1 however it is turned, and the
 * wires and parts in the holes both sizes have stay in them. Unchanged, the object comes back as it was.
 */
export function withProps(object: PlacedObject, patch: Readonly<Record<string, string>>, grid: number): PlacedObject {
  const def = getDef(object.def)
  const resize = def?.resize
  const sizing = resize ? Object.keys(patch).filter((key) => resize.keys.includes(key)) : []
  if (!def || !resize || !sizing.length) return { ...object, props: { ...object.props, ...patch } }
  const rest = Object.entries(patch).filter(([key]) => !resize.keys.includes(key))
  const props = rest.length ? { ...object.props, ...Object.fromEntries(rest) } : object.props
  const id = resize.to(Object.fromEntries(sizing.map((key) => [key, patch[key]])))
  const next = id === object.def ? undefined : getDef(id)
  if (!next) return props === object.props ? object : { ...object, props }
  const resized: PlacedObject = { ...object, def: id, ...(props && { props }) }
  const kept = def.pins.find((pin) => getPin(next, pin.id))
  const before = kept && pinPoint(object, kept.id, grid)
  const after = kept && pinPoint(resized, kept.id, grid)
  if (!before || !after) return resized
  return { ...resized, x: object.x + before.x - after.x, y: object.y + before.y - after.y }
}
