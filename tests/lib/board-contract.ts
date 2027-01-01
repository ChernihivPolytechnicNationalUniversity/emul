import { globSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { allDefs } from "@/schematic/registry"
import type { ComponentDef } from "@/schematic/types"

/** What a board can have, read from its own definition. Each is tested once per board, by one file. */
const CAPABILITIES = {
  ethernet: (d: ComponentDef) => !!d.ethernet,
  usb: (d: ComponentDef) => !!d.nativeUsb,
  power: (d: ComponentDef) => !!d.chip,
  serial: (d: ComponentDef) => d.pins.some((p) => p.hostSerial),
  wifi: (d: ComponentDef) => d.radios?.includes("wifi") ?? false,
  bluetooth: (d: ComponentDef) => d.radios?.includes("ble") ?? false,
} satisfies Record<string, (d: ComponentDef) => boolean>
export type Capability = keyof typeof CAPABILITIES

const boardsWith = (capability: Capability) =>
  allDefs().filter((d) => d.category === "boards" && !d.retired && CAPABILITIES[capability](d)).map((d) => d.id).sort()

/**
 * One test for every board that has the capability. `setups` says what each board needs for it, usually its
 * firmware. A board without a setup fails, and so does a setup for a board that lacks the capability.
 */
export function eachBoardWith<T>(capability: Capability, setups: Record<string, T>, test: (board: string, setup: T) => Promise<void> | void) {
  describe(capability, () => {
    it("is tested once on every board that has it", () => {
      expect(Object.keys(setups).sort()).toEqual(boardsWith(capability))
      const root = join(import.meta.dirname, "..")
      const files = globSync("**/*.test.{ts,tsx}", { cwd: root }).filter((file) => new RegExp(`eachBoardWith(<\\w+>)?\\("${capability}"`).test(readFileSync(join(root, file), "utf8")))
      expect(files, "files that test it").toHaveLength(1)
    })
    const cases = Object.entries(setups).map(([board, setup]) => {
      const source = setup && typeof setup === "object" && "source" in setup && setup.source
      return { board, setup, title: source ? `${board} (${source})` : board }
    })
    it.each(cases)("$title", async ({ board, setup }) => test(board, setup))
  })
}
