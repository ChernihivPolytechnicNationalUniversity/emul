import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("Transformer", {
  width: 12.7, height: 9.5, angle: 270, mirror: true, first: "Pulse", second: "HX1198NL",
  caption: "T1", labelSize: 1.5, zoom: 100,
})

const meta = preview.meta({
  title: "Field/Passives/Transformer",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Packages = meta.story(stories.comparison([
  ["Netduino T1", {}],
  ["Nucleo U11", { height: 10.5, angle: 180, mirror: false, first: "KMS-1102NL", second: "" }],
]))

export const Zoom = meta.story(stories.zoom)
