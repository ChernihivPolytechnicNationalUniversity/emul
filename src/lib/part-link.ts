import { CATALOGUE } from "../schematic/catalogue.gen"
import type { CatalogueEntry } from "../schematic/types"

export const PART_PARAM = "part"

export const partLink = (id: string) => `/?${PART_PARAM}=${encodeURIComponent(id)}`

export function partFromSearch(search: string): CatalogueEntry | null {
  const id = new URLSearchParams(search).get(PART_PARAM)
  return CATALOGUE.find((p) => p.id === id && !p.retired) ?? null
}
