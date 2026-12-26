import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import preview from "../../../.storybook/preview"
import { dimensions, example, gallery, labelAndView, mirror, print, printControls, view } from "./FixedLinkControls"
import { DetailGallery, ZeroOhmSelectorPreview, type SelectorControls } from "./FixedLinkPreview"
import { ZeroOhmSelector } from "./ZeroOhmSelector"

const footprint = { width: 4.15, height: 1.3 }
const defaults: SelectorControls = { ...footprint, angle: 0, mirror: false, initial: false, ...print, caption: "H9", ...view }

const meta = preview.meta({
  title: "Field/Contacts/ZeroOhmSelector",
  component: ZeroOhmSelectorPreview,
  parameters: { controls: controlsFor("ZeroOhmSelector") },
  args: defaults,
  argTypes: {
    ...dimensions, mirror,
    initial: { name: "Start on right", description: "Fit the chip on pads 2 and 3 before mirroring. Otherwise it joins pads 1 and 2.", control: "boolean" },
    ...printControls, ...labelAndView,
  },
})

export const Playground = meta.story({
  play: async ({ globals, canvas, userEvent, args }) => {
    if (!globals.exercise) return
    const part = canvas.getByRole("button")
    const origin = part.querySelector("[data-feature=zero]")?.getAttribute("transform")
    await userEvent.click(part)
    await expect(part).toHaveAttribute("data-pair", args.initial ? "1-2" : "2-3")
    if (origin) await expect(part.querySelector("[data-feature=zero]")).not.toHaveAttribute("transform", origin)
    await userEvent.keyboard("[Enter]")
    await expect(part).toHaveAttribute("data-pair", args.initial ? "2-3" : "1-2")
    if (origin) await expect(part.querySelector("[data-feature=zero]")).toHaveAttribute("transform", origin)
    part.blur()
  },
})

export const States = meta.story({
  parameters: example,
  render: () => <div className={gallery}>
    {[false, true].map(right => <figure key={String(right)}>
      <svg width={160} height={80} viewBox="-2.4 -1.2 4.8 2.4">
        <ZeroOhmSelector {...footprint} value={right} print={{ angle: 0, scale: 100 }} tier="full" />
      </svg>
      <figcaption>{right ? "Pads 2–3" : "Pads 1–2"}</figcaption>
    </figure>)}
  </div>,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-feature=land]")).toHaveLength(6)
    await expect(canvasElement.querySelectorAll("[data-feature=zero]")).toHaveLength(2)
  },
})

export const Zoom = meta.story({
  parameters: example,
  render: () => <DetailGallery>{tier => <ZeroOhmSelectorPreview {...defaults} tier={tier} />}</DetailGallery>,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-feature=chip]")).toHaveLength(3)
    await expect(canvasElement.querySelectorAll("[data-feature=zero]")).toHaveLength(1)
  },
})
