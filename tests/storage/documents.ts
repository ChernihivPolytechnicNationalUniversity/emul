import { SCHEMATIC_VERSION } from "@/schematic/migrate"

const parts = {
  objects: [
    { id: "r1", def: "resistor", x: 240, y: 240, props: { ref: "R1", value: "1k" } },
    { id: "r2", def: "resistor", x: 480, y: 240, props: { ref: "R2", value: "2k" } },
  ],
  wires: [],
  parts: {},
}

export const releasedText = (mark = "1k") => JSON.stringify({ ...parts, objects: parts.objects.map((o, i) => (i ? o : { ...o, props: { ...o.props, value: mark } })), version: 5 })
export const currentText = (mark = "1k") => JSON.stringify({ ...JSON.parse(releasedText(mark)), version: SCHEMATIC_VERSION })
export const newerText = JSON.stringify({ ...parts, version: SCHEMATIC_VERSION + 1 })
export const throwingText = JSON.stringify({ objects: [null], wires: [], parts: {}, version: 5 })
