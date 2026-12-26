import preview from "../../../.storybook/preview"
import { mountedStories } from "./MountedPreview"

const stories = mountedStories("Crystal", {
  width: 6, height: 3.5, form: "SMD metal", angle: 180, first: "250",
  caption: "Y1", labelSize: 1.25, zoom: 220,
})

const meta = preview.meta({
  title: "Field/Timing/Crystal",
  ...stories.meta,
})

export const Playground = meta.story(stories.playground)

export const Packages = meta.story(stories.comparison([
  ["Netduino Y1", {}],
  ["Uno Y1", { form: "Metal", width: 10.9, height: 4.65, showPrint: false, first: "", zoom: 130 }],
  ["H405 Q1", { form: "Metal with leads", width: 13, height: 4.7, angle: 90, first: "8.000", zoom: 110 }],
  ["Uno Y2", { form: "Ceramic", width: 3.2, height: 1.3, angle: 0, showPrint: false, first: "", zoom: 400 }],
  ["H405 Q2", { form: "Cylindrical", width: 6, height: 2, angle: 0, showPrint: false, first: "", zoom: 210 }],
]))

export const Zoom = meta.story(stories.zoom)
