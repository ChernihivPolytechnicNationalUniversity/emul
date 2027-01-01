import { getDef } from "@/schematic/registry"
import { pinKey, type ComponentDef, type PlacedObject } from "@/schematic/types"
import { formatSI } from "./units"
import { GROUND, type Netlist } from "./netlist"

/** What keeps a bare chip in reset, or its program from it. */
export type CircuitTrouble = { pin: string; title: string; detail: string; fix: string }
/** `supplies`: what has to be up for it to answer, and `off` what to say while it is not. */
export type FoundFlash = { bytes: number; chip?: string; supplies: { net: number; ground: number; least: number; off: CircuitTrouble }[] }

/** A resistor up to this in a signal line leaves it one line: 27 Ω of USB, 33 Ω of a bus. */
const LINE_OHMS = 100
/** Hardware design with RP2350, §4: 1 kΩ between XOUT and its crystal. */
const CRYSTAL_SERIES_OHMS = 2e3
/** An ammeter or a closed jumper in the way of a current. */
const WIRE_OHMS = 1

type Bench = { net: Netlist; objects: readonly PlacedObject[]; object: string; def: ComponentDef }

const netOf = (net: Netlist, object: string, pin: string) => net.pinNet.get(pinKey(object, pin)) ?? net.nodeNet.get(pinKey(object, pin))

/** The nets a line reaches through resistors of up to `ohms`; ground ends it. */
export function reach(net: Netlist, from: number | undefined, ohms: number): Set<number> {
  const found = new Set<number>()
  if (from === undefined) return found
  const queue = [from]
  while (queue.length) {
    const at = queue.pop()!
    if (found.has(at)) continue
    found.add(at)
    if (at === GROUND) continue
    for (const el of net.elements) {
      if (el.kind === "V" && el.value === 0 && !el.amplitude) {
        if (el.plus === at) queue.push(el.minus)
        else if (el.minus === at) queue.push(el.plus)
      }
      if (el.kind !== "R" || el.live || !(el.value <= ohms)) continue
      if (el.a === at) queue.push(el.b)
      else if (el.b === at) queue.push(el.a)
    }
  }
  return found
}

export const crystalSide = (net: Netlist, from: number | undefined) => reach(net, from, CRYSTAL_SERIES_OHMS)

const labelOf = (def: ComponentDef, pin: string) => def.pins.find((p) => p.id === pin)?.label ?? pin
const refOf = (o: PlacedObject) => o.props?.ref || getDef(o.def)?.name || o.id

/** Why the converter does not make the core's voltage: `wrong` stops the chip whatever that voltage is, a coil that is not there only while nothing else feeds the core. */
export function coilTrouble({ net, object, def }: Bench): (CircuitTrouble & { wrong: boolean }) | null {
  const coil = def.mcuCircuit?.coil
  if (!coil) return null
  const [from, to] = [netOf(net, object, coil.from), netOf(net, object, coil.to)]
  const feedback = coil.feedback === undefined ? undefined : netOf(net, object, coil.feedback)
  const [lx, out] = [labelOf(def, coil.from), labelOf(def, coil.to)]
  if (feedback !== undefined && feedback === (net.groundOf.get(object) ?? GROUND)) return null
  if (from !== undefined && to !== undefined && reach(net, from, LINE_OHMS).has(to))
    return { wrong: true, pin: coil.from, title: `${lx} is wired straight to ${out}`, detail: `${lx} switches the whole supply on and off. Without a coil nothing turns that into a steady voltage.`, fix: `Put the coil between ${lx} and ${out}.` }
  const near = reach(net, from, WIRE_OHMS)
  const far = reach(net, to, WIRE_OHMS)
  const wound = net.elements.some((el) => el.kind === "L" && ((near.has(el.a) && far.has(el.b)) || (near.has(el.b) && far.has(el.a))))
  if (!wound) return { wrong: false, pin: coil.from, title: `no coil between ${lx} and ${out}`, detail: `The regulator inside the chip makes the voltage of its core through a coil from ${lx} to ${out}.`, fix: `Wire a coil from ${lx} to ${out}, and a capacitor from ${out} to ground.` }
  if (coil.feedback !== undefined && !(feedback !== undefined && far.has(feedback)))
    return { wrong: true, pin: coil.feedback, title: `${labelOf(def, coil.feedback)} is not on ${out}`, detail: `The regulator measures its output there. Without it the voltage on ${out} rises past what the core takes.`, fix: `Wire ${labelOf(def, coil.feedback)} to ${out}.` }
  return null
}

/** The serial flash on the chip's memory pins, or which of them is not where the flash needs it. */
export function flashOf({ net, objects, object, def }: Bench): FoundFlash | CircuitTrouble | null {
  const at = def.mcuCircuit?.flash
  if (!at) return null
  const ground = net.groundOf.get(object) ?? GROUND
  const own = { net: netOf(net, object, at.supply) ?? GROUND, ground, least: at.least, off: { pin: at.supply, title: `${labelOf(def, at.supply)} has no supply`, detail: "It feeds the pins and the flash the program is in. The boot ROM finds nothing there.", fix: `Wire ${labelOf(def, at.supply)} to its supply.` } }
  if ("inside" in at) return { bytes: at.inside, supplies: [own] }
  const line = (pin: string) => reach(net, netOf(net, object, pin), LINE_OHMS)
  const chips = objects.flatMap((o) => {
    const theirs = getDef(o.def)
    return theirs?.flashChip ? [{ o, own: theirs, chip: theirs.flashChip }] : []
  })
  const lines = { select: line(at.select), clock: line(at.clock), data: at.data.map(line) }
  const on = (reached: Set<number>, o: PlacedObject, pin: string) => {
    const n = netOf(net, o.id, pin)
    return n !== undefined && reached.has(n)
  }
  const wired = chips.map(({ o, own, chip }) => {
    const pairs = [[at.select, chip.select, lines.select], [at.clock, chip.clock, lines.clock], [at.data[0], chip.data[0], lines.data[0]], [at.data[1], chip.data[1], lines.data[1]]] as const
    const missing = pairs.filter(([, theirs, reached]) => !on(reached, o, theirs))
    return { o, own, chip, missing }
  })
  const best = wired.sort((a, b) => a.missing.length - b.missing.length)[0]
  const need = `${[at.select, at.clock, ...at.data].map((p) => labelOf(def, p)).join(", ")}`
  if (!best || best.missing.length === 4)
    return { pin: at.select, title: "there is no flash to run a program from", detail: "The chip has no program memory of its own. Its boot ROM found nothing on the QSPI pins.", fix: `Wire a serial flash, a W25Q128JV for one, to ${need}.` }
  if (best.missing.length) {
    const [mine, theirs] = best.missing[0]
    return { pin: mine, title: `the flash ${refOf(best.o)} does not answer`, detail: `${labelOf(def, mine)} is not wired to its pin ${labelOf(best.own, theirs)}.`, fix: `Wire ${labelOf(def, mine)} to ${labelOf(best.own, theirs)} of ${refOf(best.o)}.` }
  }
  const { chip, o } = best
  const fed = netOf(net, o.id, chip.supply)
  const off: CircuitTrouble = { pin: at.select, title: `the flash ${refOf(o)} has no supply`, detail: `It needs ${chip.least} V between ${labelOf(best.own, chip.supply)} and ${labelOf(best.own, chip.ground)} to answer.`, fix: `Wire ${labelOf(best.own, chip.supply)} of ${refOf(o)} to its supply and ${labelOf(best.own, chip.ground)} to ground.` }
  if (![...net.pinNet].some(([key, at]) => at === fed && !key.startsWith(`${o.id}:`))) return off
  return { bytes: chip.bytes, chip: o.id, supplies: [own, { net: fed ?? GROUND, ground: netOf(net, o.id, chip.ground) ?? GROUND, least: chip.least, off }] }
}

const volts = (v: number) => `${Math.max(0, v).toFixed(2)} V`

export const supplyTrouble = (def: ComponentDef, pin: string, v: number, least: number): CircuitTrouble => ({
  pin,
  title: `${labelOf(def, pin)} has ${v < 0.05 ? "no supply" : `only ${volts(v)}`}`,
  detail: `The chip stays in reset until ${labelOf(def, pin)} is above ${volts(least)}.`,
  fix: `Wire ${labelOf(def, pin)} to its supply.`,
})

export const crystalTrouble = (def: ComponentDef, hz: number | null): CircuitTrouble => {
  const { in: a, out: b, hz: fits } = def.mcuCircuit!.crystal!
  const needed = fits.map((f) => formatSI(f, "Hz", 3)).join(" or ")
  return hz === null
    ? { pin: a, title: "there is no crystal", detail: `The chip takes its clock from a ${needed} crystal between ${labelOf(def, a)} and ${labelOf(def, b)}.`, fix: `Wire a ${needed} crystal between ${labelOf(def, a)} and ${labelOf(def, b)}.` }
    : { pin: a, title: `its crystal is ${formatSI(hz, "Hz", 3)}`, detail: `The program is built for ${needed}: with another crystal its timing, its serial ports and its radio are off.`, fix: `Put in a ${needed} crystal.` }
}
