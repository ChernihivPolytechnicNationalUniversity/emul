import { dispatch, editsText, typesAhead, type KeyPress } from "@/lib/keys"
import { KEYMAP } from "@/lib/keymap"

export type NetworkCommand = "remove" | "selectAll" | "deselect"
const COMMANDS: NetworkCommand[] = ["remove", "selectAll", "deselect"]

export function networkKey(e: KeyPress & Pick<KeyboardEvent, "preventDefault" | "target">, run: (command: NetworkCommand) => void): boolean {
  if (editsText(e.target) || typesAhead(e.target)) return false
  return dispatch(e, COMMANDS.map((command) => ({ keys: KEYMAP[command], run: () => run(command) })))
}
