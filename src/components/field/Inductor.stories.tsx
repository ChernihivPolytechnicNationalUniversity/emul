import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("Inductor", {
  width: 3.3, height: 3.3, angle: 90, caption: "L1", labelSize: 1.2, zoom: 400,
})

const meta = preview.meta({
  title: "Field/Passives/Inductor",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Packages = meta.story(stories.comparison([
  ["Netduino L1", { width: 3.302, height: 3.302 }],
  ["Uno L2", { width: 2, height: 1.25, angle: 0 }],
]))

export const Zoom = meta.story(stories.zoom)
