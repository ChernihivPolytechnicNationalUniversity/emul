import { cut, type PcbOpening } from "@/schematic/pcb"

export type ModuleProfile = { corner: number; openings: PcbOpening[] }

const holes = (count: number, x: number, ys: number[], size = 1) =>
  ys.flatMap(y => Array.from({ length: count },(_,i) => cut("Plated bore",x+2.54*i,y,size)))

export const moduleProfiles: Record<string, ModuleProfile> = {
  "usb-uart-ch340g": { corner: 0, openings: [] },
  "usb-uart-cp2102": { corner: 0, openings: holes(4,12.5,[1.4,14.1]) },
  "usb-uart-ft232rl": { corner: 0, openings: holes(9,5.64,[1.38,16.62]) },
}
