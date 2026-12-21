import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("ChipResistor", {
  width: 1.6, height: .9, first: "0", caption: "JMP1", labelSize: .4, zoom: 800,
})

const meta = preview.meta({
  title: "Field/Passives/ChipResistor",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Markings = meta.story(stories.comparison([
  ["Open746I-C JMP1", {}],
  ["Open746I-C R1", { angle: 270, first: "472" }],
  ["Open746I-C R5", { showPrint: false, first: "" }],
]))

export const Zoom = meta.story(stories.zoom)
