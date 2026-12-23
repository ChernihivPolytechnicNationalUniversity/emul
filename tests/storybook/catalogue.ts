import { entries } from "./library"

export type PublishedPage = { title: string; examples: Record<string, string> }

export const catalogue: Record<string, PublishedPage> = Object.fromEntries(entries.filter(e => e.type === "docs").map(({ id, title }) => [
  id.replace(/--docs$/, ""),
  { title, examples: Object.fromEntries(entries.filter(e => e.type === "story" && e.title === title).map(e => [e.id.split("--")[1], e.name])) },
]))
