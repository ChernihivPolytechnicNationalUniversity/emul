import { TARGETS, type ArduinoBoard, type BuildOptions, type Esp8266Board, type OptLevel, type Target } from "emul-shared/source"
import { espChipById } from "@/mcu/esp8266/chip"
import { avrFcpu } from "@/project/avr-clock"
import type { ComponentDef, PlacedObject } from "@/schematic/types"

/** What a board compiles at until its project says otherwise: a Debug build, as CubeIDE starts one. */
export const DEFAULT_BUILD_OPT: OptLevel = "-O0"
export const ARDUINO_BUILD_OPT: OptLevel = "-Os"

export const isArduinoTarget = (target: Target | undefined) => target === "atmega328p" || target === "esp8266ex"

/** The build target of a board or chip: its chip's id (an AVR's, upper-case in its profile, too). */
export const buildTarget = (def: Pick<ComponentDef, "chip"> | undefined): Target | undefined =>
  espChipById(def?.chip ?? "") ? "esp8266ex" : TARGETS.find((t) => t === def?.chip?.toLowerCase())

/** The level a board's project compiles at: an AVR or an ESP8266 builds at -Os as the Arduino IDE does, since avr-libc's delays are only right when optimized. */
export const buildOpt = (board: PlacedObject | null | undefined, target: Target | undefined): OptLevel =>
  board?.build?.opt ?? (isArduinoTarget(target) ? ARDUINO_BUILD_OPT : DEFAULT_BUILD_OPT)

/** The Arduino boards by their def ids: a sketch is built with the board's define and pin variant. */
const ARDUINO: Record<string, ArduinoBoard> = { "arduino-nano": "nano", "arduino-uno": "uno" }
const ESP8266: Record<string, Esp8266Board> = { "d1-mini": "d1_mini", "d1-r2": "d1_mini", "d1-r1": "d1", "esp-01": "esp01", "esp-01s": "esp01s" }

/**
 * The options the Compile button sends for a board. The examples' prebuilt images are made
 * with the same (scripts/example-firmware.ts), so one stands for what Compile would give.
 */
export function buildOptions(board: PlacedObject, def: ComponentDef, target: Target): BuildOptions {
  const opt = buildOpt(board, target)
  if (target === "esp8266ex") return { opt, ...(ESP8266[def.id] ? { esp8266: ESP8266[def.id] } : {}) }
  if (target !== "atmega328p") return { opt }
  const arduino = ARDUINO[def.id]
  return { opt, fcpu: avrFcpu(def, board.props), ...(arduino ? { arduino } : {}) }
}
