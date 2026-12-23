import { readFileSync } from "node:fs"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it, vi } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import { layouts } from "@/schematic/boards/layouts"
import type { BoardLayout } from "@/schematic/boards/layout"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { sourceFor } from "@/schematic/boards/model"
import { partPolicy } from "@/schematic/part-library"

vi.mock("@/components/field/PCB", () => ({ PCB: () => "[PCB]" }))
vi.mock("@/components/field/Pin", () => ({ Pin: () => "[Pin]" }))
vi.mock("@/components/field/PinHeader", () => ({ PinHeader: () => "[PinHeader]" }))
vi.mock("@/components/field/TemporaryRibbon", () => ({ TemporaryRibbon: () => "[TemporaryRibbon]" }))
vi.mock("@/components/field/Soon", () => ({ Soon: () => "[Soon]" }))
vi.mock("@/components/field/PushButton", () => ({ PushButton: () => "[PushButton]" }))
vi.mock("@/components/field/Joystick", () => ({ Joystick: () => "[Joystick]" }))
vi.mock("@/components/field/Jumper", () => ({ Jumper: () => "[Jumper]" }))
vi.mock("@/components/field/SlideSwitch", () => ({ SlideSwitch: () => "[SlideSwitch]" }))
vi.mock("@/components/field/SolderBridge", () => ({ SolderBridge: () => "[SolderBridge]" }))
vi.mock("@/components/field/ZeroOhmLink", () => ({ ZeroOhmLink: () => "[ZeroOhmLink]" }))
vi.mock("@/components/field/ZeroOhmSelector", () => ({ ZeroOhmSelector: () => "[ZeroOhmSelector]" }))
vi.mock("@/components/field/UsbConnector", () => ({ UsbConnector: () => "[UsbConnector]" }))
vi.mock("@/components/field/DcConnector", () => ({ DcConnector: () => "[DcConnector]" }))
vi.mock("@/components/field/SmdLed", () => ({ SmdLed: () => "[SmdLed]" }))
vi.mock("@/components/field/IcPackage", () => ({ IcPackage: () => "[IcPackage]" }))
vi.mock("@/components/field/MountedParts", () => Object.fromEntries([
  "ChipResistor","ChipCapacitor","ResistorArray","ChipDiode","ElectrolyticCan","TantalumCapacitor","PolarisedCapacitor",
  "FerriteBead","Inductor","Transformer","EsdSuppressor","Fuse","Varistor","Transistor","Accelerometer","Crystal",
].map(name => [name,() => "["+name+"]"])))

function trace(markup: string) {
  const stack: string[] = []
  const calls: string[] = []
  for (const token of markup.match(/<[^>]+>|\[\w+\]|[^<[]+/g) ?? []) {
    if (token.startsWith("<g ")) {
      const ref = token.match(/data-(?:ref|reserved|mate|daughter)="([^"]+)"/)?.[1]
      stack.push(ref ?? stack.at(-1) ?? "carrier")
    } else if (token === "</g>") stack.pop()
    else if (/^\[\w+\]$/.test(token)) calls.push(stack.at(-1)+token)
    else throw Error("Drawing outside the component library at "+stack.at(-1)+": "+token)
  }
  return calls.sort()
}

const faces: [folder: string,key: string,layout: BoardLayout][] = [
  ...Object.entries(layouts).map(([key,layout]): [string,string,BoardLayout] => ["boards",key,layout]),
  ...Object.entries(moduleLayouts).map(([key,layout]): [string,string,BoardLayout] => ["modules",key,layout]),
]

for (const [folder,key,layout] of faces) {
  const inventory: Record<string,string> = JSON.parse(readFileSync(new URL("./"+folder+"/"+key+".json",import.meta.url),"utf8"))
  const parts = Object.entries(inventory).map(([ref,kind]) => ref+"["+kind+"]")
  const substrate = ["carrier[PCB]",...layout.soon.map(area => area.ref+"[Soon]")]
  if (key === "open746i-c") substrate.push("Core746I[PCB]","P16[PinHeader]","P17[PinHeader]")
  for (const id of layout.models) it(id+" renders the exact registered component at every reference with no other drawing", () => {
    for (const [ref,kind] of Object.entries(inventory)) {
      const temporary = id === "open746i-c" && ref === "base:P15"
      expect(partPolicy(kind)?.status,ref).toBe(temporary ? "temporary" : "approved")
    }
    for (const rotation of [0,90,180,270] as const) for (const [focus,px] of [[false,10],[true,30],[true,.48]] as const) {
      const selected = focus
      const image = renderToStaticMarkup(createElement(BoardFace,{ layout,source:sourceFor(id),rotation,px,focus,selected,
        pick:() => {}, select:() => {}, states:{} }))
      const actual = trace(image)
      const expected = [...parts,...substrate].sort()
      if (px > 1) expect(actual).toEqual(expected)
      else {
        expect(actual.filter(item => !expected.includes(item))).toEqual([])
        expect(new Set(actual).size).toBe(actual.length)
        expect(actual).toEqual(expect.arrayContaining(substrate))
      }
    }
  })
}

it.each(["<path d='M0 0Z'/>","<image/>","<rect/>","<text>pin</text>","manual caption","<custom/>"])(
  "detects unowned content left after removing every library renderer: %s", extra => {
    expect(() => trace('<g data-ref="J6">[PinHeader]'+extra+'</g>')).toThrow(/J6/)
  })
