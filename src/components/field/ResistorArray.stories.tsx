import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("ResistorArray", {
  width: 2, height: 1, pins: 8, angle: 90, caption: "R4", labelSize: .6, zoom: 750,
})

const meta = preview.meta({
  title: "Field/Passives/ResistorArray",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Packages = meta.story(stories.comparison([
  ["Netduino R4", {}],
  ["Netduino R14", { width: 1, pins: 4, angle: 180 }],
  ["Uno RN1", { width: 3.2, height: 1.6, angle: 270, zoom: 430, showPrint: true, first: "103" }],
]))

export const Zoom = meta.story(stories.zoom)
