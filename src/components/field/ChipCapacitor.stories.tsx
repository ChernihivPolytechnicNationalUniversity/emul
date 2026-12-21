import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("ChipCapacitor", {
  width: 1.6, height: .9, caption: "C1", labelSize: .4, zoom: 800,
})

const meta = preview.meta({
  title: "Field/Passives/ChipCapacitor",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Packages = meta.story(stories.comparison([
  ["Black Pill C1", { width: 1, height: .5, angle: 90 }],
  ["Open746I-C C1", {}],
  ["Netduino C1", { width: 2, height: 1.25, angle: 270 }],
]))

export const Zoom = meta.story(stories.zoom)
