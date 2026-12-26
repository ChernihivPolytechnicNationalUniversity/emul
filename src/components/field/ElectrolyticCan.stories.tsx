import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("ElectrolyticCan", {
  width: 6.6, angle: 270, first: "47", second: "25V", caption: "PC1", labelSize: 1.5, zoom: 200,
})

const meta = preview.meta({
  title: "Field/Passives/ElectrolyticCan",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Polarity = meta.story(stories.comparison([
  ["Uno PC1", {}],
  ["Negative on left", { angle: 0 }],
  ["Negative on right", { angle: 0, mirror: true }],
]))

export const Zoom = meta.story(stories.zoom)
