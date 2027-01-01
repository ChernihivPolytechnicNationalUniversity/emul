export type Band = "2.4" | "5" | "6" | "both" | "all"
export type Generation = "1" | "2" | "3" | "4" | "5" | "6" | "6e" | "7"

export const GENERATIONS: { value: Generation; label: string; bands: Band[]; note: string }[] = [
  { value: "1", label: "Wi-Fi 1 (802.11b)", bands: ["2.4"], note: "1999, up to 11 Mbit/s." },
  { value: "2", label: "Wi-Fi 2 (802.11a)", bands: ["5"], note: "1999, up to 54 Mbit/s, 5 GHz only." },
  { value: "3", label: "Wi-Fi 3 (802.11g)", bands: ["2.4"], note: "2003, up to 54 Mbit/s." },
  { value: "4", label: "Wi-Fi 4 (802.11n)", bands: ["2.4", "5", "both"], note: "2009. The newest most small boards speak." },
  { value: "5", label: "Wi-Fi 5 (802.11ac)", bands: ["both", "5"], note: "2013, 5 GHz. Such a router works as Wi-Fi 4 on 2.4 GHz." },
  { value: "6", label: "Wi-Fi 6 (802.11ax)", bands: ["both", "2.4", "5"], note: "2021. Older devices still join on 2.4 GHz." },
  { value: "6e", label: "Wi-Fi 6E (802.11ax)", bands: ["all", "both", "2.4", "5", "6"], note: "Wi-Fi 6 with the 6 GHz band." },
  { value: "7", label: "Wi-Fi 7 (802.11be)", bands: ["all", "both", "2.4", "5", "6"], note: "2024. Older devices still join on 2.4 GHz." },
]
export const DEFAULT_GENERATION: Generation = "4"
export const BAND_LABELS: Record<Band, string> = { "2.4": "2.4 GHz", "5": "5 GHz", "6": "6 GHz", both: "2.4 + 5 GHz", all: "2.4 + 5 + 6 GHz" }
export const generationOf = (value: Generation | undefined) => GENERATIONS.find((g) => g.value === (value ?? DEFAULT_GENERATION))!
export function bandOf(d: { generation?: Generation; band?: Band }): Band {
  const { bands } = generationOf(d.generation)
  return d.band && bands.includes(d.band) ? d.band : bands[0]
}
export const has24 = (band: Band) => band === "2.4" || band === "both" || band === "all"
