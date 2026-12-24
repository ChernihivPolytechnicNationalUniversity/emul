import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("EsdSuppressor", {
  width: 1.04, height: .51, angle: 270, caption: "D4", labelSize: .4, zoom: 1300,
})

const meta = preview.meta({
  title: "Field/Protection/EsdSuppressor",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Orientation = meta.story(stories.comparison([
  ["Horizontal", { angle: 0 }],
  ["Netduino D4", {}],
]))

export const Zoom = meta.story(stories.zoom)
