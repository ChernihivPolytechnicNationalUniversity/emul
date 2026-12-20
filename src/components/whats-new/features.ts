import { DOCS_HOME } from "@/lib/docs-link"
import partsDocs from "@/assets/whats-new/parts-docs.webp"

export type FeatureAction = { label: string; href: string } | { label: string; example: string }

export type Feature = {
  id: string
  date: string
  title: string
  text: string
  media?: { src: string; alt: string; kind?: "image" | "video" }
  action?: FeatureAction
}

export const FEATURES: readonly Feature[] = [
  {
    id: "parts-docs",
    date: "2026-12-20",
    title: "Every part has a docs page",
    text: "Pinouts, how each part works and examples you can run. Press Docs in the menu bar.",
    media: { src: partsDocs, alt: "An NE555 astable flasher from the NE555 docs page" },
    action: { label: "Open the docs", href: DOCS_HOME },
  },
]
