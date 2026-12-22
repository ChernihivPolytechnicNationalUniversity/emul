import { boardOutline, boardProfiles } from "@/components/field/pcb-examples"
import { cut, pcb } from "@/schematic/pcb"
import type { BoardLayout } from "./model"

export const profiles: Record<string, keyof typeof boardProfiles> = {
  "arduino-uno": "Arduino Uno", "arduino-nano": "Arduino Nano", "weact-blackpill-f411": "Black Pill",
  "stm32f4-discovery": "STM32F4 Discovery", "nucleo-f429zi": "Nucleo-F429ZI",
  "olimex-stm32-h405": "STM32-H405", "netduino-plus-2": "Netduino Plus 2", "open746i-c": "Open746I-C",
}

export function workingProfile({ width, height, models }: BoardLayout) {
  const key = profiles[models[0]]
  const source = boardProfiles[key]
  const netduino = [[13,2.54],[66.04,22.86],[66.04,50.8]]
  const extra = (width-source.width)/2
  const nucleo = [[11,27.4],[59.1,28],[11.9,104.5],[57.9,104.5]]
  const openings = source.openings.map((hole,i) => {
    if (hole.kind === "Edge slot") {
      const x = hole.x + (hole.x < source.width/2 ? .5 : 1.5)*extra
      return cut(hole.kind,x,hole.y,hole.size,{ length:hole.length+extra })
    }
    if (key === "Nucleo-F429ZI") {
      const [x,y] = nucleo[i] ?? [hole.x,hole.y]
      return { ...hole,x:x+extra,y }
    }
    if (key === "Netduino Plus 2") return { ...hole,x:netduino[i][0],y:netduino[i][1] }
    return { ...hole,x:hole.x*width/source.width,y:hole.y*height/source.height }
  })
  return pcb(width,height,openings,boardOutline(key,width,height))
}
