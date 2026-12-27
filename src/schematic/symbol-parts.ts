import { isSmdLed, type SmdLedPart } from "./smd-led"
import type { PartDef } from "./types"

type BoardOnly = "usb" | "dc" | "ethernet" | "display" | "screen" | "link" | "trimmer"
type LedPart = Extract<PartDef, { type: "led" }>
export type SymbolPart = Exclude<PartDef, { type: BoardOnly | "led" }> | (LedPart & { style: "glow" | "segment" }) | SmdLedPart

const boardOnly: ReadonlySet<PartDef["type"]> = new Set<BoardOnly>(["usb", "dc", "ethernet", "display", "screen", "link", "trimmer"])

export const isSymbolPart = (part: PartDef): part is SymbolPart => (part.type === "led" ? part.style === "glow" || part.style === "segment" || isSmdLed(part) : !boardOnly.has(part.type))
