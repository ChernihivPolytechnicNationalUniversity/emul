import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import preview from "../../../.storybook/preview"
import { dimensions, example, gallery, labelAndView, mirror, view } from "./FixedLinkControls"
import { DetailGallery, SolderBridgePreview, type SolderControls } from "./FixedLinkPreview"
import { SolderBridge } from "./SolderBridge"

const boot = { width: 3.81, height: 1.52 }
const defaults: SolderControls = { ...boot, angle: 0, mirror: false, pads: 3, initial: true, caption: "BOOT0", ...view }

const meta = preview.meta({
  title: "Field/Contacts/SolderBridge",
  component: SolderBridgePreview,
  parameters: { controls: controlsFor("SolderBridge") },
  args: defaults,
  argTypes: {
    ...dimensions, mirror: { ...mirror, if: { arg: "pads", eq: 3 } },
    pads: { name: "Pads", description: "Open or close two pads. On three pads, move the bridge to the other pair.", control: "inline-radio", options: [2, 3] },
    initial: { name: "Start closed or right", description: "Close two pads or join pads 2 and 3 before mirroring. Otherwise start open or on pads 1 and 2.", control: "boolean" },
    ...labelAndView,
  },
})

export const Playground = meta.story({
  play: async ({ globals, canvas, userEvent, args }) => {
    if (!globals.exercise) return
    const part = canvas.getByRole("button")
    const pair = (active: boolean) => args.pads === 3 ? active ? "2-3" : "1-2" : active ? "1-2" : "open"
    await userEvent.click(part)
    await expect(part).toHaveAttribute("data-pair", pair(!args.initial))
    await userEvent.keyboard("[Space]")
    await expect(part).toHaveAttribute("data-pair", pair(args.initial))
    part.blur()
  },
})

export const States = meta.story({
  parameters: example,
  render: () => <div className={gallery}>
    {([2, 3] as const).flatMap(pads => [false, true].map(active =>
      <figure key={pads + String(active)}>
        <svg width={168} height={104} viewBox="-2.1 -1.3 4.2 2.6">
          <SolderBridge {...(pads === 3 ? boot : { width: 3.15, height: 2.05 })} pads={pads} active={active} tier="full" />
        </svg>
        <figcaption>{pads === 2 ? active ? "Closed" : "Open" : active ? "Pads 2–3" : "Pads 1–2"}</figcaption>
      </figure>))}
  </div>,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-feature=contact]")).toHaveLength(10)
    await expect(canvasElement.querySelectorAll("[data-feature=joint]")).toHaveLength(3)
  },
})

export const Zoom = meta.story({
  parameters: example,
  render: () => <DetailGallery>{detail => <SolderBridgePreview {...defaults} detail={detail} />}</DetailGallery>,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-feature=joint]")).toHaveLength(3)
    await expect(canvasElement.querySelectorAll("[data-feature=contact]")).toHaveLength(3)
  },
})
