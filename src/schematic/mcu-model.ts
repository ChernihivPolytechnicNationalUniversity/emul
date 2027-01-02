import { batteryRows, chipById, type ChipProfile, type PadClasses } from "@/mcu/chip"
import { isAdcPad } from "@/mcu/periph/adc"
import { parsePad } from "@/mcu/pads"
import { resetRunAmps } from "@/mcu/supply"
import type { ComponentDef, ModelElement, NodeRef } from "./types"

/**
 * Electrical model of an MCU on a component, generated from its chip profile: the supply
 * load, the reset and boot pins with their internal resistors, and one GPIO driver per pad,
 * every one carrying the datasheet's absolute maximum ratings. Both bare chips and boards
 * with an MCU on them build their model from this, so the numbers live in one place.
 *
 * Damage is per component: exceeding any rating burns the whole part and shorts its supply
 * (the `supply` element), which is what a fried die does — a pin driven past its absolute
 * maximum blows its protection diode onto the rail, and the die behind it goes with it. The
 * simulation loop then stops the core.
 */
export function mcuModel(chip: ChipProfile, at: { vdd: NodeRef; gnd: NodeRef; pads: NodeRef[]; nrst?: NodeRef; boot0?: NodeRef; vbat?: NodeRef; vref?: NodeRef; vcap?: NodeRef; vddusb?: NodeRef; vddsdmmc?: NodeRef }): ModelElement[] {
  const e = chip.electrical
  const pin = { voltage: e.pinVoltageMax, current: e.pinCurrentMax, fail: "short" } as const
  const out: ModelElement[] = [
    // Supply current as a load the loop sets by power mode (run at the reset clock until firmware says
    // otherwise); over-voltage destroys the part.
    { kind: "R", a: at.vdd, b: at.gnd, value: e.vdd / (e.supply ? resetRunAmps(e.supply) : e.idd.run[0] + e.idd.run[1] * (chip.resetMHz ?? 16)), live: "$idd", supply: true, limits: { voltage: e.vddMax, reverse: e.pads?.reverseVolts, fail: "short" } },
  ]
  if (at.vbat && batteryRows(chip)) out.push({ kind: "R", a: at.vbat, b: at.gnd, value: e.pads?.reverseVolts ? RATED_BACKUP_DOMAIN_IDLE_OHMS : BACKUP_DOMAIN_IDLE_OHMS, live: "$vbat", hidden: true, limits: e.pads?.reverseVolts ? { voltage: e.vddMax, reverse: e.pads.reverseVolts, fail: "short" } : undefined })
  if (at.vref && e.adcReference) out.push({ kind: "R", a: at.vref, b: at.gnd, value: REFERENCE_IDLE_OHMS, live: "$vref", hidden: true })
  if (at.vcap && e.coreRegulator) out.push({ kind: "REG", in: at.vdd, out: at.vcap, gnd: at.gnd, value: e.coreRegulator.volts, imax: e.coreRegulator.inrushAmps, live: e.coreRegulator.byScale ? "$vcap" : undefined, label: "Core regulator (VCAP)" })
  // NRST idles high on the internal pull-up; a button or the supervisor pulls it low.
  if (at.nrst) out.push({ kind: "R", a: at.nrst, b: at.vdd, value: e.nrstPullUp, limits: e.nrstVoltageMax ? undefined : pin })
  if (e.pads && e.nrstVoltageMax && at.nrst)
    out.push({ kind: "GPIO", node: at.nrst, clamp: { injection: e.pads.injectedCurrentMax }, limits: { ...pin, voltage: e.nrstVoltageMax } })
  if (e.pads && e.bootVoltageMax && !e.boot0PullDown && at.boot0)
    out.push({ kind: "GPIO", node: at.boot0, clamp: { injection: e.pads.injectedCurrentMax }, limits: { ...pin, voltage: e.bootVoltageMax } })
  if (at.boot0 && e.boot0PullDown) out.push({ kind: "R", a: at.boot0, b: at.gnd, value: e.boot0PullDown, limits: { ...pin, voltage: e.bootVoltageMax ?? pin.voltage } })
  const drive = e.outputOhms ? { ohms: e.outputOhms } : undefined
  for (const node of at.pads) {
    const vddNode = at.vddusb && USB_TRANSCEIVER_PADS.has(node) ? at.vddusb : at.vddsdmmc && SDMMC2_PADS.has(node) ? at.vddsdmmc : at.vdd
    out.push({ kind: "GPIO", node, vddNode, drive, capacitance: e.pinCapacitance, limits: pin })
  }
  return out
}

const USB_TRANSCEIVER_PADS: ReadonlySet<NodeRef> = new Set(["PA11", "PA12", "PB14", "PB15"])
const SDMMC2_PADS: ReadonlySet<NodeRef> = new Set(["PD6", "PD7", "PG9", "PG10", "PG11", "PG12"])
const BACKUP_DOMAIN_IDLE_OHMS = 1e12
const REFERENCE_IDLE_OHMS = 1e12
const RATED_BACKUP_DOMAIN_IDLE_OHMS = 1e8
const BACKUP_DOMAIN_SUPPLY = "$backup-domain"
const BACKUP_DOMAIN_SWITCH = "$backup-domain-switch"

type Pad = Extract<ModelElement, { kind: "GPIO" }>

type McuDefinition = Pick<ComponentDef, "chip" | "model" | "pins" | "mcuPower" | "mcuVdda">

function classify(el: Pad, pad: string, classes: PadClasses, def: McuDefinition, relatedRail?: NodeRef): Pad {
  const fail = el.limits?.fail ?? "short"
  if (classes.tta.pads.includes(pad)) {
    const rail = classes.tta.oneWay ? undefined : classes.tta.clampToVdda ? def.mcuVdda ?? el.vddNode : el.vddNode
    return { ...el, clamp: { injection: classes.injectedCurrentMax, rail }, limits: { current: el.limits?.current, voltage: classes.tta.voltageMax, fail } }
  }
  const backup = classes.backupDomain.pads.includes(pad)
  const vbus = classes.vbus?.pads.includes(pad) ? classes.vbus : undefined
  const switched = backup && classes.backupDomain.switchOhms !== undefined
  return {
    ...el,
    vddNode: switched ? BACKUP_DOMAIN_SUPPLY : el.vddNode,
    ratingNode: classes.ft.voltageMax && relatedRail !== el.vddNode ? relatedRail : undefined,
    pull: classes.otgId.pads.includes(pad) ? classes.otgId.pullOhms : undefined,
    clamp: { injection: classes.injectedCurrentMax },
    limits: { current: backup ? classes.backupDomain.currentMax : el.limits?.current, ...(vbus ? { voltage: vbus.voltageMax } : { aboveSupply: classes.ft.aboveVdd, voltage: classes.ft.voltageMax }), fail },
  }
}

export function withPadClasses<T extends McuDefinition>(def: T): T {
  const classes = def.chip ? chipById(def.chip)?.electrical.pads : undefined
  if (!classes || !def.model) return def
  const padOf = (node: NodeRef) => (node.startsWith("$") ? node.slice(1) : def.pins.find((p) => p.id === node)?.mcu)
  let backupFeed: NodeRef | undefined
  const model = def.model.map((el): ModelElement => {
    if (el.kind !== "GPIO") return el
    const pad = padOf(el.node)
    const ref = pad && parsePad(pad)
    if (!pad || !ref) return el
    if (classes.backupDomain.pads.includes(pad) && classes.backupDomain.switchOhms !== undefined) backupFeed ??= el.vddNode
    return classify(el, pad, classes, def, isAdcPad(ref.port, ref.pin) ? def.mcuVdda : def.mcuPower)
  })
  if (backupFeed)
    model.push(
      { kind: "V", plus: backupFeed, minus: BACKUP_DOMAIN_SWITCH, value: classes.backupDomain.switchDrop ?? 0 },
      { kind: "R", a: BACKUP_DOMAIN_SWITCH, b: BACKUP_DOMAIN_SUPPLY, value: classes.backupDomain.switchOhms!, label: "Backup-domain power switch", limits: { current: classes.backupDomain.currentMax, fail: "short" } },
    )
  return { ...def, model }
}
