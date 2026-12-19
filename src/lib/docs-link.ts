const base = (import.meta.env.VITE_DOCS_URL ?? (import.meta.env.DEV ? "http://127.0.0.1:4321" : "")).replace(/\/$/, "")

export const DOCS_HOME = `${base}/docs/`

export const docsLink = (part: { id: string; category: string }) => `${base}/docs/parts/${part.category}/${part.id}/`
