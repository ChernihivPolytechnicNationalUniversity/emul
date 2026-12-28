import { amountText, parseAmount } from "./amount"

/** A run no shorter than the finest step the solver takes, and no longer than its clock still counts those steps. */
const SHORTEST = 1e-9
const LONGEST = 1e4

/** Seconds as the field shows them: "10 ms", "2.5 s". */
export const endText = (seconds: number) => amountText(seconds, "s")

/** The seconds a text means, null when it means none a run can go. */
export function parseEnd(text: string, shown: number): number | null {
  const seconds = parseAmount(text, "s", shown)
  return seconds !== null && seconds >= SHORTEST && seconds <= LONGEST ? seconds : null
}
