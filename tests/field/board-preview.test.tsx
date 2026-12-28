import { createRoot } from "react-dom/client"
import { describe, expect, it, vi } from "vitest"
import { BoardPreview } from "@/docs/BoardAssembly"
import { boards, operableLooking, pressesOn } from "./board-presses"

async function docsPage(id: string) {
  const host = document.createElement("div")
  host.style.cssText = "position:fixed;inset:0"
  document.body.append(host)
  const root = createRoot(host)
  root.render(<BoardPreview model={id} zoom={300} />)
  await vi.waitFor(() => expect(host.querySelector("[data-board-view] [data-ref]")).toBeTruthy(), { timeout: 5000, interval: 20 })
  const looks = operableLooking(host.querySelector("[data-board-view]")!)
  root.unmount()
  host.remove()
  return looks
}

describe("a board on its documentation page", () => {
  it.each(boards)("%s looks operable where it is on the field, and at its lamps", async (id, def, parts) => {
    const onField = new Set(pressesOn(def, parts).map(({ ref }) => ref))
    const lamps = new Set(parts.filter(({ kind }) => kind === "SmdLed").map(({ ref }) => ref))
    const onPage = await docsPage(id)
    expect.soft([...onPage.keys()].filter((ref) => !onField.has(ref) && !lamps.has(ref)), "operable here, dead on the field").toEqual([])
    expect.soft([...onField].filter((ref) => !onPage.has(ref)), "operable on the field, dead here").toEqual([])
  })
})
