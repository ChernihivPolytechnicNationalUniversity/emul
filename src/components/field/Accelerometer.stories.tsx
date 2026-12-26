import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("Accelerometer", {
  width: 3, height: 5, first: "302D", caption: "U5", labelSize: 1.1, zoom: 260,
})

const meta = preview.meta({
  title: "Field/Sensors/Accelerometer",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Orientation = meta.story(stories.comparison([
  ["Discovery U5", {}],
  ["Quarter turn", { angle: 90 }],
  ["Mirrored", { mirror: true }],
]))

export const Zoom = meta.story(stories.zoom)
