import { icPackagePrint } from "@/schematic/ic-package"
import { mountedPrint, type MountedName } from "@/schematic/mounted-part"
import { uprightAngle, type CasePrint } from "@/schematic/part-label"
import { buttonPackages, buttonPrint } from "@/schematic/push-button"
import type { BoardMark, Placement } from "./layout"

type Marked = Extract<Placement,{ kind: "IcPackage" | MountedName }>

export function uprightMark(p: Marked, rotation: number, mark: BoardMark) {
  const stampAt = (angle: number) => p.kind === "IcPackage" ? icPackagePrint(p,{ ...mark,angle },!!p.mirror)
    : mountedPrint(p.kind,p.width,p.height ?? p.width,!!p.mirror,{ ...mark,angle })
  const print: CasePrint = { ...mark,angle: uprightAngle((p.angle ?? 0)+rotation,angle => stampAt(angle)?.size ?? 0) }
  return { print,stamp: stampAt(print.angle!) }
}

export function uprightButton(name: keyof typeof buttonPackages, turn: number, mark: BoardMark): CasePrint {
  return { ...mark,angle: uprightAngle(turn,angle => buttonPrint(buttonPackages[name],{ ...mark,angle },false).size) }
}
