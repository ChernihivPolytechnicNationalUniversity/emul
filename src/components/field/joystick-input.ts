import { bounceFlips, bounceSeed } from "@/sim/bounce"

export const joystickAxes = {
  up: { x: 0, y: -1, label: "A" },
  right: { x: 1, y: 0, label: "B" },
  left: { x: -1, y: 0, label: "C" },
  down: { x: 0, y: 1, label: "D" },
} as const

export type JoystickAxis = keyof typeof joystickAxes
export type JoystickRotation = 0 | 90 | 180 | 270
export type JoystickContact = JoystickAxis | "center"
export type JoystickDirection = JoystickContact | "neutral"
export type JoystickTier = "full" | "simple" | "silhouette"

export const joystickTier = (cellPx: number): JoystickTier => cellPx >= 12 ? "full" : cellPx >= 5 ? "simple" : "silhouette"
export const joystickCapRadius = 1.6
export const joystickLabelSize = 2.32
export const joystickCenterRadius = 2
export const joystickCapFill = (direction: JoystickDirection) => direction === "center" ? "var(--foreground)" : "var(--secondary)"

export type JoystickMarkings = {
  rotation?: JoystickRotation
  arrows?: boolean
  showLabels?: boolean
  labelSizeMm?: number
  labelGap?: number
  labels?: Partial<Record<JoystickAxis, string>>
}

export function joystickLegend(contact: JoystickAxis, labels?: JoystickMarkings["labels"]) {
  return (labels?.[contact] ?? joystickAxes[contact].label).trim().slice(0, 6)
}

export function joystickWidth({ rotation = 0, arrows = true, showLabels = true, labelSizeMm = joystickLabelSize, labels }: JoystickMarkings) {
  if (!showLabels || !labels) return 19
  const across: JoystickAxis[] = rotation % 180 ? ["up", "down"] : ["left", "right"]
  const length = Math.max(...across.map(name => joystickLegend(name, labels).length))
  return Math.max(19, (arrows ? 16 : 13) + length * labelSizeMm * 1.25)
}

export function joystickTrace(contact: JoystickContact, cycle: number, edge: "press" | "release", limitMs: number, seedKey: string = contact) {
  const transition = 2 * (cycle - 1) + (edge === "press" ? 0 : 1)
  return limitMs > 0 ? bounceFlips(bounceSeed(seedKey, transition), 0, limitMs / 1000) : []
}

export function joystickTransform(direction: JoystickDirection) {
  if (direction === "center") return "scale(0.78)"
  if (direction === "neutral") return "translate(0 0)"
  const { x, y } = joystickAxes[direction]
  return `translate(${x * 0.72} ${y * 0.72})`
}

export function joystickAim(x: number, y: number, pxPerMm: number, centerAllowed: boolean, centerRadiusMm = joystickCenterRadius): JoystickDirection {
  const radius = Math.min(3, Math.max(centerRadiusMm, 6 / pxPerMm))
  if (Math.hypot(x, y) <= radius) return centerAllowed ? "center" : "neutral"
  return Math.abs(y) >= Math.abs(x) ? y < 0 ? "up" : "down" : x < 0 ? "left" : "right"
}

const clockwise: JoystickAxis[] = ["up", "right", "down", "left"]

export function rotatedContact(contact: JoystickContact, degrees: number): JoystickContact {
  if (contact === "center") return contact
  return clockwise[(clockwise.indexOf(contact) + 4 + degrees / 90) % 4]
}

const keys = new Map<string, JoystickContact>([
  ["ArrowUp", "up"], ["ArrowRight", "right"], ["ArrowLeft", "left"], ["ArrowDown", "down"],
  [" ", "center"], ["Enter", "center"],
])

export function bindJoystickInput(target: SVGGElement, onChange: (direction: JoystickDirection) => void, centerRadiusMm = joystickCenterRadius, rotation: JoystickRotation = 0) {
  const listeners = new AbortController()
  const { signal } = listeners
  const held = new Map<string, JoystickContact>()
  let pointer: number | undefined
  let centerAllowed = false
  let current: JoystickDirection = "neutral"

  function move(direction: JoystickDirection) {
    if (direction === current) return
    current = direction
    onChange(direction)
  }
  function release() {
    held.clear()
    const id = pointer
    pointer = undefined
    if (id !== undefined && target.hasPointerCapture(id)) target.releasePointerCapture(id)
    move("neutral")
  }
  function aim(event: PointerEvent) {
    if (pointer !== event.pointerId) return
    const matrix = target.getScreenCTM()
    if (!matrix) return release()
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    const next = joystickAim(x, y, Math.hypot(matrix.a, matrix.b), centerAllowed, centerRadiusMm)
    centerAllowed = next === "center"
    move(next)
  }
  function key(event: KeyboardEvent) {
    if (event.type === "keydown") delete target.dataset.pointerFocus
    if (event.key === "Escape") return release()
    const contact = keys.get(event.key)
    if (!contact) return
    event.preventDefault()
    event.stopPropagation()
    if (pointer !== undefined || event.repeat) return
    if (event.type === "keydown") held.set(event.key, rotatedContact(contact, -rotation))
    else held.delete(event.key)
    const active = Array.from(held.values())
    move(active.findLast(c => c !== "center") ?? active.at(-1) ?? "neutral")
  }
  target.addEventListener("pointerdown", event => {
    if (event.button || pointer !== undefined || held.size) return
    target.dataset.pointerFocus = ""
    target.focus({ preventScroll: true })
    target.setPointerCapture(event.pointerId)
    pointer = event.pointerId
    centerAllowed = true
    aim(event)
  }, { signal })
  target.addEventListener("pointermove", aim, { signal })
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    target.addEventListener(type, event => { if (event.pointerId === pointer) release() }, { signal })
  }
  target.addEventListener("keydown", key, { signal })
  target.addEventListener("keyup", key, { signal })
  target.addEventListener("blur", () => {
    delete target.dataset.pointerFocus
    release()
  }, { signal })
  window.addEventListener("blur", release, { signal })
  return () => {
    listeners.abort()
    release()
  }
}
