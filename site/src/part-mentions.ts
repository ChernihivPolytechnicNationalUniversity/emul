import { CATALOGUE } from "../../src/schematic/catalogue.gen.ts"
import namesZh from "./data/names-zh.json" with { type: "json" }

const NAMES_ZH = namesZh as Record<string, [string, string]>
const LIVE = CATALOGUE.filter((p) => !p.retired)
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

export type Mention = { id: string; start: number; end: number }

export function proseMask(text: string): boolean[] {
  const mask = Array.from({ length: text.length }, () => true)
  const hide = (re: RegExp) => {
    for (const m of text.matchAll(re)) for (let i = m.index!; i < m.index! + m[0].length; i++) mask[i] = false
  }
  hide(/^---[\s\S]*?\n---\n/g)
  hide(/^import .*$/gm)
  hide(/^#{1,6} .*$/gm)
  hide(/<[A-Za-z][^>]*?\/>/gs)
  hide(/<\/?[A-Za-z][^>]*>/g)
  hide(/\$\$[\s\S]*?\$\$/g)
  hide(/\$[^$\n]+\$/g)
  hide(/`[^`\n]+`/g)
  hide(/\[[^\]]*\]\([^)]*\)/g)
  return mask
}

function terms(lang: string) {
  const zh = lang === "zh-CN"
  return LIVE.map((p) => ({ id: p.id, name: zh ? NAMES_ZH[p.id]?.[0] : p.name }))
    .filter((t) => t.name && [...t.name].length >= (zh ? 2 : 3))
    .sort((a, b) => b.name!.length - a.name!.length)
}

export function mentions(text: string, lang: string, self: string): Mention[] {
  const zh = lang === "zh-CN"
  const mask = proseMask(text)
  const taken = Array.from({ length: text.length }, () => false)
  const found: Mention[] = []
  for (const { id, name } of terms(lang)) {
    const re = zh ? new RegExp(escape(name!), "g") : new RegExp(`\\b${escape(name!)}(?:s|es)?\\b`, "gi")
    for (const m of text.matchAll(re)) {
      const start = m.index!
      const end = start + m[0].length
      let free = true
      for (let i = start; i < end; i++) if (!mask[i] || taken[i]) free = false
      if (!free) continue
      for (let i = start; i < end; i++) taken[i] = true
      if (id !== self) found.push({ id, start, end })
    }
  }
  return found.sort((a, b) => a.start - b.start)
}

export const linkedParts = (text: string) => new Set([...text.matchAll(/\]\(part:([a-z0-9-]+)\)/g)].map((m) => m[1]))
