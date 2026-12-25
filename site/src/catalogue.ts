import { CATALOGUE } from "../../src/schematic/catalogue.gen.ts"
import { CATEGORIES } from "../../src/schematic/categories.ts"

export const PARTS = CATALOGUE.filter((p) => !p.retired)
export const partById = (id: string) => PARTS.find((p) => p.id === id)
export { CATEGORIES }
