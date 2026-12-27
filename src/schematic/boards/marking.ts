import { icPackagePrint, type IcPrint } from "@/schematic/ic-package"
import { instrumentPrint } from "@/schematic/instrument-case"
import { mountedPrint, type MountedName } from "@/schematic/mounted-part"
import { readable, signedTurn, uprightAngle, type CasePrint } from "@/schematic/part-label"
import { buttonPackages, buttonPrint, type PushButtonPackage } from "@/schematic/push-button"
import type { BoardMark, Placement } from "./layout"

type Unplaced<P> = P extends unknown ? Omit<P,"ref" | "x" | "y"> : never
type Marked = Unplaced<Extract<Placement,{ kind: "IcPackage" | "InstrumentCase" | MountedName }>>

export function uprightMark(p: Marked, rotation: number, mark: IcPrint) {
  const stampAt = (angle: number) => p.kind === "IcPackage" ? icPackagePrint(p,{ ...mark,angle },!!p.mirror)
    : p.kind === "InstrumentCase" ? instrumentPrint(p.width,p.height,{ ...mark,angle },p.channels)
    : mountedPrint(p.kind,p.width,p.height ?? p.width,!!p.mirror,{ ...mark,angle })
  const turn = (p.angle ?? 0)+rotation
  const angle = mark.angle === undefined ? uprightAngle(turn,angle => stampAt(angle)?.size ?? 0)
    : signedTurn(mark.angle+readable(turn+mark.angle))
  const print = { ...mark,angle }
  return { print,stamp: stampAt(angle) }
}

export function uprightCap(part: PushButtonPackage, turn: number, mark: BoardMark): CasePrint {
  return { ...mark,angle: uprightAngle(turn,angle => buttonPrint(part,{ ...mark,angle },false).size) }
}

export const uprightButton = (name: keyof typeof buttonPackages, turn: number, mark: BoardMark) => uprightCap(buttonPackages[name],turn,mark)

export function turnedPrint(upright: IcPrint, printAngle: number): IcPrint {
  return { ...upright,angle: signedTurn((upright.angle ?? 0)+printAngle) }
}
