import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("Inductor", {
  width: 3, height: 3, angle: 90, core: "Round", caption: "L1", labelSize: 1.2, zoom: 400,
})

const meta = preview.meta({
  title: "Field/Passives/Inductor",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Packages = meta.story(stories.comparison([
  ["Netduino L1", { core: "None" }],
  ["Uno L2", { width: 2, height: 1.25, angle: 0, core: "None" }],
]))

export const Cores = meta.story(stories.comparison([
  ["Round core", { width: 6.86, height: 6.47, angle: 0, first: "100", zoom: 200 }],
  ["Moulded block", { width: 6.86, height: 6.47, angle: 0, first: "100", core: "None", zoom: 200 }],
]))

export const Zoom = meta.story(stories.zoom)
