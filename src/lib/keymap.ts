import { alternatives, editsText, matchesAny, shortcutLabel, type KeyPress, type Keys, type Shortcut } from "./keys"
import { currentPlatform, type Platform } from "./platform"

type PerPlatform = { readonly default: Keys } & { readonly [P in Platform]?: Keys }
type Entry = Keys | PerPlatform

const REDO_BY_Z = { key: "z", mod: true, shift: true, repeats: true } as const satisfies Shortcut
const REDO_BY_Y = { key: "y", mod: true, repeats: true } as const satisfies Shortcut
const DELETE = { key: "Delete" } as const satisfies Shortcut
const BACKSPACE = { key: "Backspace" } as const satisfies Shortcut

const BINDINGS = {
  undo: { key: "z", mod: true, repeats: true },
  redo: { default: [REDO_BY_Z, REDO_BY_Y], windows: [REDO_BY_Y, REDO_BY_Z], apple: [REDO_BY_Z, REDO_BY_Y] },
  cut: { key: "x", mod: true },
  copy: { key: "c", mod: true },
  paste: { key: "v", mod: true },
  duplicate: { key: "d", mod: true },
  selectAll: { key: "a", mod: true },
  deselect: { key: "Escape" },
  remove: { default: [DELETE, BACKSPACE], apple: [BACKSPACE, DELETE], chromeos: [BACKSPACE, DELETE] },
  rotate: { key: "r", repeats: true },
  rotateBack: { key: "r", shift: true, repeats: true },
  flipHorizontal: { key: "x" },
  flipVertical: { key: "y" },
  rotateAlone: { key: "r", alt: true, repeats: true },
  rotateBackAlone: { key: "r", alt: true, shift: true, repeats: true },
  flipHorizontalAlone: { key: "x", alt: true },
  flipVerticalAlone: { key: "y", alt: true },
  reroute: { key: "t" },
  toolSelect: { key: "v" },
  toolHand: { key: "h" },
  toolWire: { key: "w" },
  joinHere: { key: "j" },
  shortcuts: { key: "?", shift: "either" },
  measure: { key: "m" },
  lineMode: { key: " ", shift: true },
  scope: { key: "o" },
  logic: { key: "l" },
  computer: { key: "p" },
  bus: { key: "b" },
  graph: { key: "g" },
  operatingPoint: { key: "d" },
  code: { key: "j", mod: true },
  sidebar: { key: "b", mod: true },
  zoomIn: [
    { key: "+", mod: true, shift: "either", repeats: true },
    { key: "=", mod: true, shift: "either", repeats: true },
  ],
  zoomOut: { key: "-", mod: true, shift: "either", repeats: true },
  zoomReset: { key: "0", mod: true, shift: "either" },
  // Shift and a digit on the digit's place, whatever the layout types there: read with digitPosition.
  fitAll: { key: "1", shift: true },
  zoomToSelection: [{ key: "2", shift: true }, { key: "f" }],
  actualSize: { key: "0", shift: true },
  // Quick Insert: the command key from anywhere but the code, "A" from the field alone.
  addHere: [{ key: "k", mod: true }, { key: "a" }],
  find: { key: "f", mod: true },
  nextProblem: { key: "F8" },
  previousProblem: { key: "F8", shift: true },
  save: { key: "s", mod: true },
  open: { key: "o", mod: true },
  projects: { key: "o", mod: true, shift: true },
  disassembly: { key: "d", mod: true, shift: true },
  continue: { key: "F5" },
  restart: { key: "F5", mod: true, shift: true },
  toggleBreakpoint: { key: "F9" },
  runToCursor: { key: "F10", mod: true },
  stepOver: { key: "F10", repeats: true },
  stepInto: { key: "F11", repeats: true },
  stepOut: { key: "F11", shift: true, repeats: true },
  stepInstruction: { key: "F11", alt: true, repeats: true },
  renameFile: { key: "F2" },
  deleteFile: { default: DELETE, apple: [{ key: "Backspace", mod: true }, DELETE], chromeos: [{ key: "Backspace", alt: true }, DELETE] },
} as const satisfies Record<string, Entry>

type Bindings = typeof BINDINGS
export type Keymap = { readonly [K in keyof Bindings]: Bindings[K] extends PerPlatform ? Keys : Bindings[K] }

const perPlatform = (entry: Entry): entry is PerPlatform => "default" in entry

export function keymapFor(platform: Platform): Keymap {
  return Object.fromEntries(Object.entries(BINDINGS).map(([name, entry]) => [name, perPlatform(entry) ? (entry[platform] ?? entry.default) : entry])) as Keymap
}

export const KEYMAP = keymapFor(currentPlatform())

const APP_COMMANDS = [KEYMAP.save, KEYMAP.open, KEYMAP.projects]

export const isAppCommand = (e: KeyPress) => APP_COMMANDS.some((keys) => matchesAny(e, keys))

export function stopUnlessAppCommand(e: { nativeEvent: KeyPress; stopPropagation: () => void }) {
  if (!isAppCommand(e.nativeEvent)) e.stopPropagation()
}

export function historyKey(e: KeyPress & Pick<KeyboardEvent, "target">): "undo" | "redo" | null {
  const target = e.target as HTMLElement | null
  if (target?.closest?.('[role="dialog"], [role="alertdialog"], .monaco-editor .find-widget, .monaco-editor .rename-box')) return null
  if (editsText(target) && !target?.closest?.(".monaco-editor")) return null
  return matchesAny(e, KEYMAP.undo) ? "undo" : matchesAny(e, KEYMAP.redo) ? "redo" : null
}

export const labelFor = (keys: Keys, platform: Platform = currentPlatform()) => shortcutLabel(alternatives(keys)[0], platform)
