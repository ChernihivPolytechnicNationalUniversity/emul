import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("ChipDiode", {
  width: 5.21, height: 2.59, angle: 180, first: "MCC", second: "SS15", caption: "D1", labelSize: .95, zoom: 250,
})

const meta = preview.meta({
  title: "Field/Semiconductors/ChipDiode",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Polarity = meta.story(stories.comparison([
  ["Netduino D1", { width: 5.207, height: 2.5908 }],
  ["Cathode on left", { angle: 0 }],
  ["Uno D1", { width: 4.6, height: 3.6, first: "M7", second: "" }],
]))

export const Zoom = meta.story(stories.zoom)
