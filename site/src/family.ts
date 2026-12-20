import data from "./data/parts.gen.json" with { type: "json" }
import { FAMILY_ZH } from "./i18n.ts"

export const FAMILIES = data.families
export const familyById = (id: string) => FAMILIES.find((f) => f.id === id)
export const familyLabel = (id: string, lang: string) => (lang === "zh-CN" && FAMILY_ZH[id]) || familyById(id)?.name || id
export const familyPath = (id: string, lang: string) => `${lang === "zh-CN" ? "/zh-cn" : ""}/families/${id}/`
