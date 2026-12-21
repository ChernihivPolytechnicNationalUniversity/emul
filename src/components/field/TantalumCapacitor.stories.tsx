import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("TantalumCapacitor", {
  width: 7.2, height: 3.4, first: "100R10", caption: "C25", labelSize: 1.2, zoom: 180,
})

const meta = preview.meta({
  title: "Field/Passives/TantalumCapacitor",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Polarity = meta.story(stories.comparison([
  ["Netduino C25", {}],
  ["Positive on right", { mirror: true }],
  ["H405 C2", { width: 3.9, height: 2.65, first: "", showPrint: false }],
]))

export const Zoom = meta.story(stories.zoom)
