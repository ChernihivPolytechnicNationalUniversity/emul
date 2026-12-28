import type * as Room from "@/collab/room"
import type * as Migrate from "@/schematic/migrate"

/**
 * Faults of our own code that no input we know brings about, for a test of how the page takes them. The only
 * file that stands in for our modules; `noFaults` belongs in the afterEach of a test that uses one.
 */
const none = () => ({
  /**
   * An update of an older project that could not keep a circuit (`rewired`) or a part's place (`setOut`).
   * The update searches for a way until its states run out, and every recorded and generated project gets one.
   */
  upgrade: { rewired: [] as string[], setOut: [] as string[] },
  /** The same of the drawing in a live session: what makes the page ask before it updates one. */
  wiringChanges: false,
})
export const faults = none()
export const noFaults = () => void Object.assign(faults, none())

// Mocks are hoisted only in the test's own file:
// vi.mock("@/schematic/migrate", (real) => import("../lib/faults").then((f) => f.migrate(real)))

export async function migrate(original: () => Promise<unknown>) {
  const real = (await original()) as typeof Migrate
  const upgraded: typeof real.upgraded = (doc) => ({ ...real.upgraded(doc), ...(real.versionOf(doc) < real.SCHEMATIC_VERSION && faults.upgrade) })
  return { ...real, upgraded }
}

export async function room(original: () => Promise<unknown>) {
  const real = (await original()) as typeof Room
  const whatChanges: typeof real.whatChanges = (upgrade) => (faults.wiringChanges ? "changes the wiring: check R1" : real.whatChanges(upgrade))
  return { ...real, whatChanges }
}
