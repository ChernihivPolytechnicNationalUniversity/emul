import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("FerriteBead", {
  width: 1, height: .5, angle: 180, caption: "L2", labelSize: .4, zoom: 1300,
})

const meta = preview.meta({
  title: "Field/Passives/FerriteBead",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Packages = meta.story(stories.comparison([
  ["Netduino L2", { zoom: 700 }],
  ["Discovery L1", { width: 1.6, height: .8, angle: 90, zoom: 700 }],
  ["Uno L1", { width: 2, height: 1.25, zoom: 700 }],
]))

export const Zoom = meta.story(stories.zoom)
