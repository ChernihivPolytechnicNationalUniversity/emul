import { open746ic } from "@/schematic/components/open746i-c"
import { parseValue } from "@/sim/units"
import { joystickAxes, joystickTrace, type JoystickContact } from "./joystick-input"

function contact(label: string) {
  const part = "JOY_" + label
  const button = open746ic.parts.find(p => p.id === part)
  if (button?.type !== "button" || !button.mcu || !button.pin) throw Error(`Missing joystick contact ${part}`)
  const ground = open746ic.model?.find(s => s.kind === "SW" && s.part === part && s.closed === "pressed")
  if (ground?.kind !== "SW") throw Error(`Missing ground switch for ${part}`)
  const link = open746ic.model?.find(s => s.kind === "SW" && s.b === ground.a && s.closed === "on")
  if (link?.kind !== "SW") throw Error(`Missing jumper for ${part}`)
  return { label, mcu: button.mcu, pin: button.pin, link: link.part, part }
}

export const openContacts = {
  up: contact(joystickAxes.up.label),
  right: contact(joystickAxes.right.label),
  left: contact(joystickAxes.left.label),
  down: contact(joystickAxes.down.label),
  center: contact("CTR"),
}
export const openDefaults = {
  bounce: open746ic.defaults?.bounce === "on",
  bounceMs: parseValue(open746ic.defaults?.tbounce ?? "") * 1000,
}

export function contactTrace(direction: JoystickContact, cycle: number, edge: "press" | "release", limitMs: number) {
  return joystickTrace(direction, cycle, edge, limitMs, "U1:" + openContacts[direction].part)
}
