import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("ChipDiode", {
  width: 5.1, height: 2.6, angle: 180, first: "MCC", second: "SS15", caption: "D1", labelSize: .95, zoom: 250,
})

const meta = preview.meta({
  title: "Field/Semiconductors/ChipDiode",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Polarity = meta.story(stories.comparison([
  ["Netduino D1", {}],
  ["Cathode on left", { angle: 0 }],
  ["Uno D1", { width: 5.3, height: 3.6, first: "M7", second: "" }],
]))

export const Zoom = meta.story(stories.zoom)
