import { BJT, DIODE, MOS, type BjtModel, type DiodeModel, type MosModel } from "./devices"

/**
 * SPICE's `.model` cards, as makers publish them: one device's parameters by name. What the card
 * leaves out is SPICE's default; what it says and these analyses have no use for is listed.
 */

export type CardKind = "D" | "NPN" | "PNP" | "NMOS" | "PMOS"

export type Card = {
  name: string
  /** Parameters that would change something and are not taken into account. */
  unused: string[]
} & (
  | { kind: "D"; diode: DiodeModel }
  | { kind: "NPN" | "PNP"; bjt: BjtModel }
  /** `body`: the diode from source to drain, straight across the pins. */
  | { kind: "NMOS" | "PMOS"; mos: MosModel; body: DiodeModel }
)

export const CARD_NAMES: Record<CardKind, string> = { D: "a diode", NPN: "an NPN transistor", PNP: "a PNP transistor", NMOS: "an N-channel MOSFET", PMOS: "a P-channel MOSFET" }

/** SPICE's suffixes as powers of ten: any case, so M is milli and MEG is mega. A mil is a thousandth of an inch. */
const SUFFIX: Record<string, number> = { t: 12, g: 9, meg: 6, k: 3, m: -3, u: -6, µ: -6, μ: -6, n: -9, p: -12, f: -15 }
const MIL = 25.4e-6

/** A number as SPICE writes it, "4.7k", "10pF", "2MEG"; letters after the suffix are a unit. NaN when it is none. */
export function spiceNumber(text: string): number {
  const m = /^([-+]?(?:\d+\.?\d*|\.\d+))(?:e([-+]?\d+))?(t|g|meg|k|mil|m|u|µ|μ|n|p|f)?[a-z%]*$/i.exec(text)
  if (!m) return NaN
  const suffix = m[3]?.toLowerCase()
  const power = Number(m[2] ?? 0)
  return suffix === "mil" ? Number(`${m[1]}e${power}`) * MIL : Number(`${m[1]}e${power + (suffix ? SUFFIX[suffix] : 0)}`)
}

/** Said on a card for the reader, or for an analysis there is none of (noise). */
const REMARKS = new Set(["mfg", "type", "vds", "ron", "qg", "iave", "ipk", "irms", "vpk", "vceo", "icrating", "nchan", "pchan", "level", "kf", "af"])
/** Zero stands for "none of it", which here is an infinite one. */
const NONE_AT_ZERO = new Set(["vaf", "var", "ikf", "ikr", "vtf", "irb", "bv", "bvcbo", "bvbe", "rds"])
/** What a device cannot be without. */
const ABOVE_ZERO = new Set(["is", "n", "nf", "nr", "ne", "nc", "nbv", "bf", "br", "vj", "vje", "vjc", "kp", "ibv", "ibvbe", "nbvbe", "nbvcbo", "a", "w", "l", "mtriode", "nk"])

/** Other names the same parameter goes by. */
const DIODE_ALIAS: Record<string, string> = { cj0: "cjo", cj: "cjo", pb: "vj", mj: "m", vb: "bv", ib: "ibv", ik: "ikf", trs: "trs1", tbv: "tbv1", pt: "xti", tref: "tnom" }
const BJT_ALIAS: Record<string, string> = { va: "vaf", vb: "var", ik: "ikf", pe: "vje", me: "mje", pc: "vjc", mc: "mjc", pt: "xti", tref: "tnom" }
const MOS_ALIAS: Record<string, string> = { vt0: "vto", vth0: "vto", cj0: "cjo", tref: "tnom" }

/** LTspice's diode of straight lines: another law under the same letter. */
const STRAIGHT_LINE_DIODE = ["ron", "roff", "vfwd", "vrev", "rrev", "ilimit", "revilimit", "epsilon", "revepsilon"]

/** SPICE's default channel, m. */
const DEFAULT_CHANNEL = 100e-6
/** With its bulk on the source a discrete MOSFET's threshold does not move, and these say nothing. */
const BULK_ONLY = new Set(["gamma", "phi", "cbs", "cgbo", "nsub", "tpg", "rsh", "js", "nrd", "nrs", "nrg", "nrb", "as", "ad", "ps", "pd", "rb"])

type Said = { name: string; type: string; flags: Set<string>; values: Map<string, number> }

/** The text's logical lines: comments out, and lines that go on with a + put together. */
function lines(text: string): string[] {
  const out: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/;.*$/, "").trim()
    if (!line || line.startsWith("*")) continue
    if (line.startsWith("+") && out.length) out[out.length - 1] += ` ${line.slice(1)}`
    else out.push(line)
  }
  return out
}

function said(text: string): Said[] | string {
  const cards: Said[] = []
  let subcircuit = false
  for (const line of lines(text)) {
    if (/^\.subckt\b/i.test(line)) subcircuit = true
    const m = /^\.model\s+(\S+)\s+(.*)$/i.exec(line)
    if (!m) continue
    if (/^ako:/i.test(m[2])) return "Paste the whole card: this one builds on another (AKO)."
    const of = /^([a-z]\w*)\s*(.*)$/i.exec(m[2])
    if (!of) return "The card names no device type."
    const flags = new Set<string>()
    const values = new Map<string, number>()
    for (const [, key, value, flag] of of[2].matchAll(/([a-z_]\w*)\s*=\s*("[^"]*"|\{[^}]*\}|[^\s,()]+)|([a-z_]\w*)/gi)) {
      if (flag) {
        flags.add(flag.toLowerCase())
        continue
      }
      const at = key.toLowerCase()
      if (REMARKS.has(at) && at !== "level" && at !== "ron") continue
      const n = spiceNumber(value)
      if (Number.isNaN(n)) return `${key} is not a number: ${value}`
      values.set(at, n)
    }
    cards.push({ name: m[1], type: of[1].toUpperCase(), flags, values })
  }
  if (cards.length) return cards
  return subcircuit ? "This is a subcircuit (.subckt). Only .model cards work here." : "There is no .model card in this text."
}

/** What `values` says about the fields of `base`, each under its own name; the rest of them to `unused`. A text when one cannot be. */
function fill<T extends Record<string, number | undefined>>(base: T, values: Map<string, number>, alias: Record<string, string>, unused: Set<string> | null): T | string {
  const out: Record<string, number | undefined> = { ...base }
  for (const [key, value] of values) {
    const field = alias[key] ?? key
    if (!(field in base)) {
      if (value !== 0 && !REMARKS.has(key)) unused?.add(key.toUpperCase())
      continue
    }
    if (value === 0 && NONE_AT_ZERO.has(field)) out[field] = Infinity
    else if (value <= 0 && ABOVE_ZERO.has(field)) return `${key.toUpperCase()} must be above zero.`
    else out[field] = value
  }
  return out as T
}

function kindOf(card: Said): CardKind | null {
  switch (card.type) {
    case "D":
    case "NPN":
    case "PNP":
    case "NMOS":
    case "PMOS":
      return card.type
    case "VDMOS":
      return card.flags.has("pchan") ? "PMOS" : "NMOS"
    default:
      return null
  }
}

function mosCard(card: Said, kind: "NMOS" | "PMOS", unused: Set<string>): Card | string {
  const { values } = card
  const sign = kind === "PMOS" ? -1 : 1
  if (card.type === "VDMOS") {
    const mos = fill(MOS, values, MOS_ALIAS, null)
    if (typeof mos === "string") return mos
    // The body diode's resistance is RB here, and RS the source's.
    const own = new Map([...values].filter(([key]) => key !== "rs").map(([key, v]): [string, number] => [key === "rb" ? "rs" : key, v]))
    const body = fill(DIODE, own, DIODE_ALIAS, null)
    if (typeof body === "string") return body
    for (const [key, value] of values) if (value !== 0 && key !== "rb" && !REMARKS.has(key) && !((MOS_ALIAS[key] ?? key) in MOS) && !((DIODE_ALIAS[key] ?? key) in DIODE)) unused.add(key.toUpperCase())
    return { kind, name: card.name, unused: [...unused], mos: { ...mos, vto: sign * mos.vto, vtotc: mos.vtotc === undefined ? undefined : sign * mos.vtotc }, body }
  }
  const level = values.get("level") ?? 1
  // Level 3 is level 1 with corrections for a short channel, which discrete parts' cards leave at zero.
  if (level !== 1 && level !== 3) return `A MOSFET card of level ${level} is not supported: use a VDMOS card, or one of level 1.`
  const geometry = { w: DEFAULT_CHANNEL, l: DEFAULT_CHANNEL, ld: 0, vto: 0, kp: 2e-5, lambda: 0, rd: 0, rs: 0, rg: 0, rds: Infinity, cgso: 0, cgdo: 0, cbd: 0, pb: 0.8, mj: 0.5, fc: 0.5, is: 1e-14, n: 1, tt: 0, tnom: MOS.tnom }
  const g = fill(geometry, new Map([...values].filter(([key]) => !BULK_ONLY.has(key))), MOS_ALIAS, unused)
  if (typeof g === "string") return g
  const long = g.l - 2 * g.ld
  if (!(long > 0)) return "LD leaves no channel: L − 2·LD must be above zero."
  const gate = g.cgdo * g.w
  const mos: MosModel = { ...MOS, vto: sign * g.vto, kp: (g.kp * g.w) / long, lambda: g.lambda, rd: g.rd, rs: g.rs, rg: g.rg, rds: g.rds, cgs: g.cgso * g.w, cgdmin: gate, cgdmax: gate, tnom: g.tnom }
  return { kind, name: card.name, unused: [...unused], mos, body: { ...DIODE, is: g.is, n: g.n, cjo: g.cbd, vj: g.pb, m: g.mj, fc: g.fc, tt: g.tt, tnom: g.tnom } }
}

function read(text: string, wants: CardKind): Card | string {
  const cards = said(text)
  if (typeof cards === "string") return cards
  const card = cards.find((c) => kindOf(c) === wants) ?? cards[0]
  const kind = kindOf(card)
  if (!kind) return `${card.type} cards are not supported.`
  if (kind !== wants) return `This card is for ${CARD_NAMES[kind]}, and this part is ${CARD_NAMES[wants]}.`
  const unused = new Set<string>()
  if (kind === "D") {
    if (STRAIGHT_LINE_DIODE.some((key) => card.values.has(key))) return "LTspice's straight-line diode (Ron, Vfwd) is not supported."
    const diode = fill(DIODE, card.values, DIODE_ALIAS, unused)
    return typeof diode === "string" ? diode : { kind, name: card.name, unused: [...unused], diode }
  }
  if (kind === "NPN" || kind === "PNP") {
    const level = card.values.get("level") ?? 1
    if (level !== 1) return `A transistor card of level ${level} is not supported: use one of level 1 (Gummel–Poon).`
    const bjt = fill(BJT, card.values, BJT_ALIAS, unused)
    return typeof bjt === "string" ? bjt : { kind, name: card.name, unused: [...unused], bjt }
  }
  return mosCard(card, kind, unused)
}

const KEPT = 32
const known = new Map<string, Card | string>()

/** The card in `text` for a part of the kind `wants`, or what is wrong with it; null when there is no text. */
export function readCard(text: string | undefined, wants: CardKind): Card | string | null {
  if (!text?.trim()) return null
  const key = `${wants} ${text}`
  let card = known.get(key)
  if (card === undefined) {
    if (known.size >= KEPT) known.clear()
    known.set(key, (card = read(text, wants)))
  }
  return card
}
