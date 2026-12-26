import type { IcContent } from "./ic-symbol"

const size = 1.3

export const pixelContent: IcContent = {
  width: size,
  height: size,
  draw: ({ x, y }) => ({
    body: [],
    parts: [{ type: "pixel", id: "P0", label: "", index: 0, size, x: x + size / 2, y: y + size / 2 }],
  }),
}
