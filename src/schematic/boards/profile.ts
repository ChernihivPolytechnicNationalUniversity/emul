import { boardOutline, boardProfiles } from "./pcb-examples"
import { cut, pcb, roundedBox } from "@/schematic/pcb"
import type { BoardLayout } from "./layout"
import { moduleProfiles } from "./module-profiles"

export const profiles: Record<string, keyof typeof boardProfiles> = {
  "arduino-uno": "Arduino Uno", "arduino-nano": "Arduino Nano", "weact-blackpill-f411": "Black Pill",
  "stm32f4-discovery": "STM32F4 Discovery", "nucleo-f429zi": "Nucleo-F429ZI",
  "olimex-stm32-h405": "STM32-H405", "netduino-plus-2": "Netduino Plus 2", "open746i-c": "Open746I-C",
}

export function cornerOf({ models }: BoardLayout) {
  if (Object.hasOwn(moduleProfiles,models[0])) return moduleProfiles[models[0]].corner
  const profile = boardProfiles[profiles[models[0]]]
  return "corner" in profile ? profile.corner : undefined
}

export function workingProfile({ width, height, models, mounts }: BoardLayout) {
  if (Object.hasOwn(moduleProfiles,models[0])) {
    const { corner, openings } = moduleProfiles[models[0]]
    return pcb(width,height,openings,roundedBox(width,height,corner))
  }
  const key = profiles[models[0]]
  const source = boardProfiles[key]
  const extra = (width-source.width)/2
  const shoulder = mounts?.find(([x]) => x > width-3)
  const placed = mounts?.map(([x,y]) => cut("Mount",x,y,3.2)) ?? []
  const openings = source.openings.filter(hole => !mounts || hole.kind !== "Mount").map(hole => {
    if (hole.kind === "Edge slot") {
      const x = hole.x + (hole.x < source.width/2 ? .5 : 1.5)*extra
      return cut(hole.kind,x,hole.y,hole.size,{ length:hole.length+extra })
    }
    if (mounts) return { ...hole,x:hole.x+extra }
    return { ...hole,x:hole.x*width/source.width,y:hole.y*height/source.height }
  })
  return pcb(width,height,[...placed,...openings],boardOutline(key,width,height,shoulder?.[1]))
}
