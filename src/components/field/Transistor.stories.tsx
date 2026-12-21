import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("Transistor", {
  width: 1.6, height: 1.7, pins: 3, angle: 270, mirror: true, caption: "Q1", labelSize: .6, zoom: 750,
})

const meta = preview.meta({
  title: "Field/Semiconductors/Transistor",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Packages = meta.story(stories.comparison([
  ["Netduino Q1", {}],
  ["Netduino Q2", { width: 2.1, height: 2.1, pins: 6, showPrint: true, first: "MA", zoom: 600 }],
  ["Uno T1", { width: 2.9, height: 1.6, angle: 90, mirror: false, zoom: 450 }],
]))

export const Zoom = meta.story(stories.zoom)
