import type { KeyPress } from "@/lib/keys"

/** A key press as a real browser sent it: the modifiers are s (Shift), m (Meta), c (Control), a (Alt), g (AltGraph). */
export type RecordedPress = [key: string, code: string, keyCode: number, modifiers: string, outcome?: "prevented" | "open"]

export const pressOf = ([key, code, keyCode, modifiers]: RecordedPress): KeyPress => ({
  key,
  code,
  keyCode,
  shiftKey: modifiers.includes("s"),
  metaKey: modifiers.includes("m"),
  ctrlKey: modifiers.includes("c"),
  altKey: modifiers.includes("a"),
  getModifierState: (name) => name === "AltGraph" && modifiers.includes("g"),
})
