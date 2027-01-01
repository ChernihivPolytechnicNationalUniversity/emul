import type { McuStatus, PortLine } from "@/sim/loop"
import type { UsartLine } from "@/sim/core-host"
import type { PadRef } from "@/mcu/pads"
import { padName } from "@/mcu/pads"
import { SAME_RATE, lineFrame, nominalBaud } from "@/sim/usart-line"

/**
 * Why an open PC port says nothing, or says garbage: one line over the terminal, from what only a
 * simulator knows, the firmware's own USART setup (B6 in emul-kb protocols/research). A terminal
 * app on a real PC can only show the silence; this names the cause, as a lab assistant leaning over
 * would: the USART that is off, the pin left a GPIO, the rate the firmware picked.
 *
 * It never changes the port by itself (a real terminal does not either): a rate that differs is a
 * button the student presses after seeing it.
 */
export type PortDiagnosis = {
  tone: "error" | "note"
  text: string
  /** The port set to what the firmware sends: the one thing a terminal can fix. */
  fix?: { baud: number; frame: string }
}

export type DiagnosisInput = {
  /** The port: its format, open and cabled, and the board behind it. */
  port: { object: string; open: boolean; plugged: boolean; baud: number; frame: string }
  line: PortLine | undefined
  openedAt: number
  /** What the Computer tab's log of the port has seen since it was opened. */
  log: { lastRx: number | null; framing: number; parity: number }
  now: number
  mcu: (object: string) => McuStatus | undefined
  /** Whether a part runs firmware (a board or a bare MCU), so a missing status means "no firmware". */
  runsFirmware: (object: string) => boolean
  /** "U1" for a part, "D1" or "PD8" for one of its pads. */
  ref: (object: string) => string
  pin: (object: string, pad: PadRef) => string
}

/** Seconds of simulated silence on an open port before it is worth a word. */
export const SILENT_S = 1
/**
 * After traffic, a pause is the firmware's own rhythm before it is a silence (a sketch printing
 * every couple of seconds, DallasTemperature's Simple): it is explained only past this.
 */
export const QUIET_AFTER_TRAFFIC_S = 5
/** Line faults that make a quiet-looking port worth explaining. */
export const FAULTS = 3

const samePad = (a: PadRef, b: PadRef) => a.port === b.port && a.pin === b.pin

const MODE_TEXT: Record<string, string> = { input: "a GPIO input", output: "a GPIO output", analog: "analog", GPIO: "a plain GPIO" }

export function diagnosePort(d: DiagnosisInput): PortDiagnosis | null {
  const { port, log } = d
  if (!port.open || !port.plugged) return null
  const heard = log.lastRx !== null && log.lastRx >= d.openedAt
  const silent = heard ? d.now - log.lastRx! >= QUIET_AFTER_TRAFFIC_S : d.now - d.openedAt >= SILENT_S
  const faulty = log.framing + log.parity >= FAULTS
  // A rate or frame that differs is a fact from the model, said at once: read at the wrong rate a
  // sparse line gives plausible garbage with no framing error at all (a 9600 bit spans a 115 200
  // frame's stop bit). Everything else waits for a second of silence or a few faults.
  const worried = silent || faulty

  const listen = d.line?.listen ?? []
  // The board behind the port, when nothing on the line runs: no firmware, no power, stopped.
  const board = port.object
  if (!listen.length) {
    if (!worried) return null
    if (d.runsFirmware(board) && !d.mcu(board)) return { tone: "error", text: `${d.ref(board)} has no firmware: nothing drives the port's line.` }
    return silent ? { tone: "note", text: "No MCU pin is on the line this port listens on." } : null
  }
  const mcus = [...new Set(listen.map((p) => p.mcu))]
  for (const object of mcus) {
    const st = d.mcu(object)
    const ref = d.ref(object)
    if (!st || !st.powered || st.halted || !st.running) {
      if (!worried) return null
      if (!st) return { tone: "error", text: `${ref} has no firmware: nothing drives the port's line.` }
      if (st.heldInReset) return { tone: "note", text: `${ref} is held in reset.` }
      if (st.waiting) return { tone: "note", text: `${ref} runs no program: ${st.waiting.detail}` }
      if (!st.powered && !st.halted) return { tone: "error", text: `${ref} has no power.` }
      if (st.halted) return { tone: "error", text: `${ref} stopped: ${st.halted}.` }
      if (st.debug) return { tone: "note", text: `${ref} is stopped in the debugger.` }
      return { tone: "note", text: `${ref} is held in reset.` }
    }
    const found = explain(d, object, ref, st.uarts ?? [], listen.filter((p) => p.mcu === object).map((p) => p.pad), silent, faulty)
    if (found) return found
  }
  return null
}

/** What one MCU's USARTs say about its pads on the port's line. */
function explain(d: DiagnosisInput, object: string, ref: string, uarts: readonly UsartLine[], pads: readonly PadRef[], silent: boolean, faulty: boolean): PortDiagnosis | null {
  for (const pad of pads) {
    const pin = d.pin(object, pad)
    const candidates = uarts.filter((u) => u.pads.some((p) => p.dir === "tx" && samePad(p.pad, pad)))
    if (!candidates.length) {
      // No hardware TX here: only a bit-banged line (SoftwareSerial) could talk on this pin.
      if (silent) return { tone: "note", text: `${pin} is no USART TX pin of ${ref}: only software serial could send on it.` }
      continue
    }
    const u = candidates.find((c) => c.enabled && c.tx) ?? candidates[0]
    const tx = u.pads.find((p) => p.dir === "tx" && samePad(p.pad, pad))!
    if (!u.enabled || !u.tx) {
      if (!silent) continue
      const why = !u.enabled ? (u.mode ? `${u.name} is in ${u.mode} mode` : `${u.name} is off`) : `${u.name}'s transmitter (TE) is off`
      const elsewhere = uarts.find((o) => o !== u && o.enabled && o.tx && o.pads.some((p) => p.dir === "tx" && p.routed))
      const where = elsewhere?.pads.filter((p) => p.dir === "tx" && p.routed).map((p) => d.pin(object, p.pad))
      const other = elsewhere && where?.length ? ` ${ref}'s ${elsewhere.name} is sending on ${where.join(", ")}, which is not on this port.` : ""
      return { tone: "error", text: `Nothing on ${pin} (${u.name}_TX): ${why}.${other}` }
    }
    if (!tx.routed) {
      if (!silent) continue
      const now = MODE_TEXT[tx.mode] ?? tx.mode
      const wanted = tx.af !== undefined ? `AF${tx.af}` : `${u.name}_TX`
      return { tone: "error", text: `${u.name} is on, but ${pin} is ${now}, not ${wanted}: the USART sends, the pin does not.` }
    }
    // The pin is the USART's: what it sends against what the port reads.
    if (!u.baud) return silent ? { tone: "error", text: `${u.name} is on with no baud rate set (its divider is 0).` } : null
    const frame = lineFrame(u)
    const rateOff = Math.abs(u.baud - d.port.baud) / d.port.baud > SAME_RATE
    if (rateOff || frame !== d.port.frame) {
      const baud = nominalBaud(u.baud)
      return { tone: "error", text: `${ref} ${u.name} sends ${baud} ${frame} on ${pin} — the port is at ${d.port.baud} ${d.port.frame}.`, fix: { baud, frame } }
    }
    if (u.invert && faulty) return { tone: "error", text: `${ref} ${u.name} sends with its TX inverted (TXINV): the port reads a line that idles low.` }
    // Set up right and silent: the firmware just is not printing (yet).
    if (silent) {
      const last = d.log.lastRx
      const quiet = last !== null && last >= d.openedAt ? `has sent nothing for ${Math.floor(d.now - last)} s` : "has sent nothing since the port opened"
      return { tone: "note", text: `${ref} ${u.name} is ready on ${pin} at ${nominalBaud(u.baud)} ${frame}: the firmware ${quiet}.` }
    }
  }
  return null
}

/** A pad's name as the board prints it, else the MCU's. */
export const padLabel = (labelOf: (pad: string) => string | undefined, family?: string) => (_object: string, pad: PadRef) => {
  const name = padName(pad, family)
  const label = labelOf(name)
  return label && label !== name ? `${label} (${name})` : name
}

/**
 * A board's own CDC port that is open and silent: the PC is not holding DTR, and CDC firmware
 * commonly prints only while it does — Arduino's `while (!Serial)`, TinyUSB's
 * `tud_cdc_connected()`, a CubeMX program that checks the control line state.
 */
export function diagnoseUsbPort(input: { open: boolean; dtr: boolean; openedAt: number; now: number; lastRx: number | null }): PortDiagnosis | null {
  if (!input.open || input.dtr || input.now - input.openedAt < SILENT_S) return null
  if (input.lastRx !== null && input.lastRx >= input.openedAt) return null
  return { tone: "note", text: "Open without DTR: CDC firmware often stays quiet until the PC asserts it (Arduino's while (!Serial), TinyUSB's tud_cdc_connected()). Turn DTR on." }
}
