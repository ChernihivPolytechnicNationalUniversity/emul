import { describe, expect, it, vi } from "vitest"
import { networkKey } from "@/components/network/network-keys"
import { historyKey } from "@/lib/keymap"

const target = (tagName: string, inside: string[] = []) => ({ tagName, type: "text", closest: (selector: string) => (selector.split(", ").some((s) => inside.includes(s)) ? {} : null) }) as unknown as EventTarget
const press = (key: string, code: string, mods: object = {}, on = target("DIV")) => ({ key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false, repeat: false, target: on, preventDefault: vi.fn(), getModifierState: () => false, ...mods }) as unknown as KeyboardEvent
const ctrl = { ctrlKey: true }

describe("the network's own keys", () => {
  it("removes, selects and lets go on the network", () => {
    const run = vi.fn()
    networkKey(press("Delete", "Delete"), run)
    networkKey(press("Backspace", "Backspace"), run)
    networkKey(press("a", "KeyA", ctrl), run)
    networkKey(press("Escape", "Escape"), run)
    expect(run.mock.calls.flat()).toEqual(["remove", "remove", "selectAll", "deselect"])
  })

  it("leaves a settings field its keys", () => {
    const run = vi.fn()
    expect(networkKey(press("Delete", "Delete", {}, target("INPUT")), run)).toBe(false)
    expect(run).not.toHaveBeenCalled()
  })
})

describe("undo is one key for the whole app", () => {
  it("answers from the field, the network, a panel and the code alike", () => {
    for (const on of [target("BODY"), target("DIV", ['[data-slot="network-panel"]']), target("BUTTON", ['[data-slot="code-panel"]']), target("TEXTAREA", [".monaco-editor"])]) {
      expect(historyKey(press("z", "KeyZ", ctrl, on))).toBe("undo")
      expect(historyKey(press("\u044f", "KeyZ", ctrl, on))).toBe("undo")
      expect(historyKey(press("Z", "KeyZ", { ctrlKey: true, shiftKey: true }, on))).toBe("redo")
      expect(historyKey(press("y", "KeyY", ctrl, on))).toBe("redo")
    }
  })

  it("leaves a text box, a dialog and the code's search their own undo", () => {
    expect(historyKey(press("z", "KeyZ", ctrl, target("INPUT")))).toBeNull()
    expect(historyKey(press("z", "KeyZ", ctrl, target("BUTTON", ['[role="dialog"]'])))).toBeNull()
    expect(historyKey(press("z", "KeyZ", ctrl, target("TEXTAREA", [".monaco-editor", ".monaco-editor .find-widget"])))).toBeNull()
  })
})
