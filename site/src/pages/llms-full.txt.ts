import type { APIRoute } from "astro"
import { englishPages, sections, text, toMarkdown } from "../llms"

export const GET: APIRoute = async () => {
  const { guides, parts, families } = sections(await englishPages())
  const ordered = [...guides, ...parts, ...families].flatMap((g) => g.pages)
  return text(ordered.map(toMarkdown).join("\n---\n\n"))
}
