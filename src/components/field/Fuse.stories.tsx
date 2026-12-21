import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("Fuse", {
  width: 3.2, height: 1.6, color: "Ink", first: "F", caption: "F1", labelSize: .6, zoom: 400,
})

const meta = preview.meta({
  title: "Field/Protection/Fuse",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Markings = meta.story(stories.comparison([
  ["Netduino F1", {}],
  ["Uno F1", { width: 4.5, height: 3.2, angle: 270, color: "Auto", showPrint: false, first: "", zoom: 300 }],
]))

export const Zoom = meta.story(stories.zoom)
