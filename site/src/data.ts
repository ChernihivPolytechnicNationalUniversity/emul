import data from "./data/parts.gen.json"

export type PinInfo = (typeof data.parts)[number]["pins"][number]
export const partData = (id: string) => data.parts.find((p) => p.id === id)
