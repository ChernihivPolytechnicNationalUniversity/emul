import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("Varistor", {
  width: 1.6, height: .8, angle: 180, caption: "Z1", labelSize: .4, zoom: 800,
})

const meta = preview.meta({
  title: "Field/Protection/Varistor",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Orientation = meta.story(stories.comparison([
  ["Uno Z1 and Z2", {}],
  ["Vertical", { angle: 90 }],
]))

export const Zoom = meta.story(stories.zoom)
