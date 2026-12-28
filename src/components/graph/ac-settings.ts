import type { AcInput } from "@/sim/sweeps"
import type { SweepRange } from "./sweep-settings"

export const inputKey = ({ objects }: AcInput) => objects[0]

/** The input of this key, or the first there is while none is chosen or its part is gone. */
export const chosenInput = (inputs: readonly AcInput[], key: string | null): AcInput | undefined => inputs.find((i) => inputKey(i) === key) ?? inputs[0]

/** Frequencies there is something to say about, Hz: a battery's diffusion takes minutes, and past the highest a wire is no wire. */
export const BAND_LIMITS: SweepRange = { from: 1e-3, to: 1e10 }
