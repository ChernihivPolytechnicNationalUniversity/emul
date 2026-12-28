import { afterEach, describe, expect, it, vi } from "vitest"
import { offerLink } from "@/lib/offer-link"

const refused = (name: string) => vi.fn().mockRejectedValue(Object.assign(new Error(name), { name }))

function device({ share, coarse = true, writeText = vi.fn().mockResolvedValue(undefined) }: { share?: unknown; coarse?: boolean; writeText?: unknown }) {
  vi.stubGlobal("navigator", { share, clipboard: { writeText } })
  vi.stubGlobal("matchMedia", () => ({ matches: coarse }))
  return writeText
}

describe("handing over a link", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("opens a phone's share sheet", async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    const copy = device({ share })
    expect(await offerLink("Blink", "https://x/s/1")).toBe("shared")
    expect(share).toHaveBeenCalledWith({ title: "Blink", url: "https://x/s/1" })
    expect(copy).not.toHaveBeenCalled()
  })

  it("leaves the clipboard alone when the share sheet is closed", async () => {
    const copy = device({ share: refused("AbortError") })
    expect(await offerLink("Blink", "u")).toBe("dismissed")
    expect(copy).not.toHaveBeenCalled()
  })

  it("copies when the sheet is refused, and on a desktop that has one", async () => {
    device({ share: refused("NotAllowedError") })
    expect(await offerLink("Blink", "u")).toBe("copied")
    const share = vi.fn()
    device({ share, coarse: false })
    expect(await offerLink("Blink", "u")).toBe("copied")
    expect(share).not.toHaveBeenCalled()
  })

  it("says so when neither is allowed", async () => {
    device({ writeText: refused("NotAllowedError") })
    expect(await offerLink("Blink", "u")).toBe("blocked")
  })
})
