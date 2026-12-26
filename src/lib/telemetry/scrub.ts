/** A link to a shared bench or a room opens it for whoever holds it: the id never leaves the page. */
export function scrubLinks(text: string): string {
  return text.replace(/\/(s|r)\/[^/?#\s"')]+/g, "/$1/…")
}

/**
 * An error's text without what may be the visitor's own: anything quoted (a file's name, a line of
 * code), and links to shared benches.
 */
export function scrubMessage(text: string): string {
  return scrubLinks(text).replace(/"[^"]*"|“[^”]*”|`[^`]*`|(?<!\w)'[^']*'/g, "“…”")
}

/** A page's address without its query, fragment and share or room id. */
export function scrubUrl(url: string): string {
  return scrubLinks(url.replace(/[?#].*$/, ""))
}
