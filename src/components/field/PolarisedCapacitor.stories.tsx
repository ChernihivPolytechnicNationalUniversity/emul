import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("PolarisedCapacitor", {
  width: 3.2, height: 1.6, angle: 270, caption: "C22", labelSize: .7, zoom: 330,
})

const meta = preview.meta({
  title: "Field/Passives/PolarisedCapacitor",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Polarity = meta.story(stories.comparison([
  ["Discovery C22", {}],
  ["Nucleo C17", { width: 3.5, height: 2.8, angle: 180, zoom: 300 }],
  ["Nucleo C18", { width: 3.2, height: 1.6, angle: 0, zoom: 400 }],
]))

export const Zoom = meta.story(stories.zoom)
