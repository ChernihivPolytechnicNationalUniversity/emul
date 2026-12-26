import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import preview from "../../../.storybook/preview"
import { dimensions, example, gallery, labelAndView, print, printControls, view } from "./FixedLinkControls"
import { DetailGallery, ZeroOhmLinkPreview, type ResistorControls } from "./FixedLinkPreview"
import { ZeroOhmLink } from "./ZeroOhmLink"

const footprint = { width: 2.4, height: 1.2 }
const defaults: ResistorControls = { ...footprint, angle: 90, initial: true, ...print, printAngle: 90, caption: "SB7", ...view }

const meta = preview.meta({
  title: "Field/Contacts/ZeroOhmLink",
  component: ZeroOhmLinkPreview,
  parameters: { controls: controlsFor("ZeroOhmLink") },
  args: defaults,
  argTypes: {
    ...dimensions,
    initial: { name: "Start fitted", description: "Place the chip across both pads at the start.", control: "boolean" },
    ...printControls, ...labelAndView,
  },
})

export const Playground = meta.story({
  play: async ({ globals, canvas, userEvent, args }) => {
    if (!globals.exercise) return
    const part = canvas.getByRole("button")
    await userEvent.click(part)
    await expect(part).toHaveAttribute("data-pair", args.initial ? "open" : "1-2")
    if (args.initial) await expect(part.querySelector("[data-feature=zero]")).toBeNull()
    await userEvent.keyboard("[Space]")
    await expect(part).toHaveAttribute("data-pair", args.initial ? "1-2" : "open")
    part.blur()
  },
})

export const States = meta.story({
  parameters: example,
  render: () => <div className={gallery}>
    {[true, false].map(fitted => <figure key={String(fitted)}>
      <svg width={100} height={132} viewBox="-1.25 -1.65 2.5 3.3">
        <ZeroOhmLink {...footprint} value={fitted} angle={90} print={{ angle: 0, scale: 100 }} tier="full" />
      </svg>
      <figcaption>{fitted ? "Fitted" : "Removed"}</figcaption>
    </figure>)}
  </div>,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-feature=chip]")).toHaveLength(1)
    await expect(canvasElement.querySelectorAll("[data-feature=zero]")).toHaveLength(1)
  },
})

export const Zoom = meta.story({
  parameters: example,
  render: () => <DetailGallery>{tier => <ZeroOhmLinkPreview {...defaults} tier={tier} />}</DetailGallery>,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-feature=chip]")).toHaveLength(3)
    await expect(canvasElement.querySelectorAll("[data-feature=termination]")).toHaveLength(2)
  },
})
