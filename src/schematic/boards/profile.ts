import { boardOutline, boardProfiles } from "./pcb-examples"
import { outlinePoints } from "@/schematic/outline-points"
import { cut, pcb, roundedBox, type PcbProfile } from "@/schematic/pcb"
import type { BoardLayout } from "./layout"
import { moduleProfiles } from "./module-profiles"

export const profiles: Record<string, keyof typeof boardProfiles> = {
  "arduino-uno": "Arduino Uno", "arduino-nano": "Arduino Nano", "weact-blackpill-f411": "Black Pill",
  "stm32f4-discovery": "STM32F4 Discovery", "nucleo-f429zi": "Nucleo-F429ZI", "nucleo-l476rg": "Nucleo-L476RG",
  "olimex-stm32-h405": "STM32-H405", "olimex-stm32-e407": "STM32-E407", "netduino-plus-2": "Netduino Plus 2", "open746i-c": "Open746I-C",
}

const roundTo = .05

export function ringOf({ width,height,outline,openings }: PcbProfile) {
  const centre = { x: width/2,y: height/2 }
  const round = outlinePoints(outline).every(at => Math.abs(Math.hypot(at.x-centre.x,at.y-centre.y)-width/2) <= roundTo)
  const hole = openings.find(o => o.kind === "Unplated bore" && Math.hypot(o.x-centre.x,o.y-centre.y) <= roundTo)
  return round && hole ? { ...centre,hole: hole.size } : undefined
}

function outlineOf(models: readonly string[]) {
  const boards = new Set(models.flatMap(id => Object.hasOwn(profiles,id) ? [profiles[id]] : []))
  const modules = new Set(models.flatMap(id => Object.hasOwn(moduleProfiles,id) ? [moduleProfiles[id]] : []))
  if (boards.size+modules.size !== 1) throw Error(models.join(", ")+" must share one outline")
  const [key] = boards, [module] = modules
  return { key,module }
}

export function cornerOf({ models, bare }: BoardLayout) {
  if (bare) return 0
  const { key,module } = outlineOf(models)
  if (module) return "corner" in module ? module.corner : undefined
  const profile = boardProfiles[key]
  return "corner" in profile ? profile.corner : undefined
}

export function workingProfile({ width, height, models, mounts, shieldStep, bare }: BoardLayout) {
  if (bare) return pcb(width,height,[],roundedBox(width,height,0))
  const { key,module } = outlineOf(models)
  if (module) return pcb(width,height,module.openings,"corner" in module ? roundedBox(width,height,module.corner) : module.outline)
  const source = boardProfiles[key]
  const extra = (width-source.width)/2
  const placed = mounts?.map(([x,y]) => cut("Mount",x,y,3.2)) ?? []
  const openings = source.openings.filter(hole => !mounts || hole.kind !== "Mount").map(hole => {
    if (hole.kind === "Edge slot") {
      const x = hole.x + (hole.x < source.width/2 ? .5 : 1.5)*extra
      return cut(hole.kind,x,hole.y,hole.size,{ length:hole.length+extra })
    }
    if (mounts) return { ...hole,x:hole.x+extra }
    return { ...hole,x:hole.x*width/source.width,y:hole.y*height/source.height }
  })
  return pcb(width,height,[...placed,...openings],boardOutline(key,width,height,shieldStep))
}
