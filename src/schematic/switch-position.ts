import type { PartState, SwitchContact } from "./types"

export const positionCount = (part: { positions?: readonly string[] }) => part.positions?.length ?? 2

export function switchPosition({ on, position }: PartState, count: number) {
  if (count > 2 && Number.isInteger(position) && position! >= 0 && position! < count) return position!
  return on ? count - 1 : 0
}

export const stateAt = (position: number, count: number): PartState => count > 2 ? { position } : { on: position === 1 }

export function switchClosed(contact: SwitchContact, state: PartState): boolean {
  if (typeof contact === "object") return switchPosition(state, contact.of) === contact.at
  return contact === "on" ? !!state.on : contact === "off" ? !state.on : !!state.pressed
}
