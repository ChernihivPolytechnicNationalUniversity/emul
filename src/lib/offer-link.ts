export type Offered = "shared" | "dismissed" | "copied" | "blocked"

/** A phone or tablet with a share sheet of its own; a desktop browser that has one still copies, as the button says. */
export const sharesNatively = () => typeof navigator.share === "function" && matchMedia("(pointer: coarse)").matches

/**
 * Hands a link over the way the device does: its share sheet, else the clipboard. "blocked" when the
 * browser allows neither any more, because the link took longer to make than the tap counts for.
 */
export async function offerLink(title: string, url: string): Promise<Offered> {
  if (sharesNatively()) {
    try {
      await navigator.share({ title, url })
      return "shared"
    } catch (e) {
      if ((e as Error).name === "AbortError") return "dismissed"
    }
  }
  try {
    await navigator.clipboard.writeText(url)
    return "copied"
  } catch {
    return "blocked"
  }
}
