import { amountText, parseAmount } from "./amount"

/** What silicon parts are rated for, °C. */
export const COLDEST = -55
export const HOTTEST = 175

export const celsiusText = (celsius: number) => amountText(celsius, "°C")

/** The temperature a text means, "85", "85 °C" or "-40C", null when it means none a circuit is run at. */
export function parseCelsius(text: string): number | null {
  const celsius = parseAmount(text.replace(/\s*°?\s*c?\s*$/i, ""), "°C", 0)
  return celsius !== null && celsius >= COLDEST && celsius <= HOTTEST ? celsius : null
}
