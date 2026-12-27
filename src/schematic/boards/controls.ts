import { seatedCaps } from "@/schematic/jumper"
import { withSettings } from "@/schematic/part-settings"
import type { EncoderValue } from "@/schematic/push-encoder"
import { positionCount, stateAt, switchPosition } from "@/schematic/switch-position"
import type { ComponentDef, PartState } from "@/schematic/types"
import { changesOver, type Placement } from "./layout"

export type PartStates = Readonly<Record<string, PartState>>

export const joystickButtons = { up: "JOY_A", right: "JOY_B", left: "JOY_C", down: "JOY_D", center: "JOY_CTR" } as const

type Contact = keyof typeof joystickButtons
export type Touch = Pick<PartState, "pressed" | "x" | "y">
export type Reading = boolean | number | Contact | "neutral" | Touch | EncoderValue
const contacts = Object.keys(joystickButtons) as Contact[]

function initiallyOn(source: ComponentDef, id: string) {
  const device = source.parts.find(d => d.id === id)
  return !!device && "initial" in device && !!device.initial?.on
}

const closes = (links: readonly string[], position: number, on: boolean) => on === (links.indexOf(links[position]) === position)

const isOn = (source: ComponentDef, states: PartStates, id: string) => states[id]?.on ?? initiallyOn(source,id)

function switchOf(source: ComponentDef, id: string) {
  const device = source.parts.find(d => d.id === id)
  if (device?.type !== "switch") throw Error("No switch " + id)
  return device
}

export const switchStops = (source: ComponentDef, id: string) => switchOf(source,id).positions

const restsBridged = (p: Placement) => p.kind === "SolderBridge" && p.pads === 3

const notTurnedByHand = new Set<Placement["kind"]>(["SmdLed","AddressableLed","Pin","ChipResistor","EthernetConnector"])

export const isControl = (p: Placement) => p.kind === "Joystick" || p.kind === "Jumper" || "bind" in p && !!p.bind && !notTurnedByHand.has(p.kind)

const stateId = (p: Placement) => "bind" in p && p.bind ? p.bind : p.ref

export const capsOf = (reading: number) => Array.from({ length: 32 },(_,i) => i+1).filter(i => reading & 1 << i-1)

export function readControl(p: Placement, source: ComponentDef, states: PartStates): Reading {
  switch (p.kind) {
    case "Joystick": return contacts.findLast(c => states[joystickButtons[c]]?.pressed) ?? "neutral"
    case "Jumper": {
      const wanted = p.links.flatMap((id,i) => closes(p.links,i,isOn(source,states,id)) ? [i+1] : [])
      return seatedCaps(p.pattern,wanted).reduce((mask,i) => mask | 1 << i-1,0)
    }
    case "MembraneKey":
    case "PushButton": return !!states[p.bind]?.pressed
    case "DisplayPanel": return !!states[p.bind]?.pressed
    case "Trimmer": return states[p.bind]?.value ?? withSettings(source,{},{})[p.bind].value!
    case "PushEncoder": return { turns: states[p.bind]?.turns ?? 0,pressed: !!states[p.push]?.pressed }
    case "SlideSwitch": {
      const device = switchOf(source,p.bind)
      return switchPosition(states[p.bind] ?? device.initial ?? {},positionCount(device))
    }
  }
  if (!("bind" in p) || !p.bind) return false
  return isOn(source,states,p.bind) !== restsBridged(p)
}

export type Patch = readonly [id: string, state: PartState]

export function turnControl(p: Placement, source: ComponentDef, states: PartStates, next: Reading): Patch[] {
  switch (p.kind) {
    case "Joystick": return contacts.flatMap((c): Patch[] => {
      const id = joystickButtons[c]
      const pressed = c === next
      return pressed === !!states[id]?.pressed ? [] : [[id,{ pressed }]]
    })
    case "Jumper": {
      if (changesOver(p)) {
        const [id] = p.links, on = isOn(source,states,id), wanted = next ? Number(next) === 1 : !on
        return wanted === on ? [] : [[id,{ on: wanted }]]
      }
      return p.links.flatMap((id,i): Patch[] => {
        const on = !!(Number(next) & 1 << i)
        return on === isOn(source,states,id) ? [] : [[id,{ on }]]
      })
    }
    case "MembraneKey":
    case "PushButton": return [[p.bind,{ pressed: !!next }]]
    case "DisplayPanel": return [[p.bind,next as Touch]]
    case "Trimmer": return [[p.bind,{ value: Number(next) }]]
    case "PushEncoder": {
      const { turns,pressed } = next as EncoderValue
      return [
        ...turns === (states[p.bind]?.turns ?? 0) ? [] : [[p.bind,{ turns }] as const],
        ...pressed === !!states[p.push]?.pressed ? [] : [[p.push,{ pressed }] as const],
      ]
    }
    case "SlideSwitch": return [[p.bind,stateAt(Number(next),positionCount(switchOf(source,p.bind)))]]
  }
  return [[stateId(p),{ on: !!next !== restsBridged(p) }]]
}
