import { readFileSync } from "node:fs"
import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import type { LiveFeed } from "@/components/field/live-feed"
import { layouts } from "@/schematic/boards/layouts"
import type { BoardLayout } from "@/schematic/boards/layout"
import { BoardFace } from "@/components/field/board/BoardFace"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { sourceFor } from "@/schematic/boards/model"
import { partPolicy } from "@/schematic/part-library"

/** What tells a library component in the drawing: an attribute only its own group carries. */
const marks: Record<string,string> = {
  "data-pcb": "PCB","data-soon": "Soon","data-header": "PinHeader","data-footprint": "PinHeader","data-ribbon": "TemporaryRibbon","data-ic-package": "IcPackage",
  "data-led": "SmdLed","data-addressable-led": "AddressableLed","data-display-panel": "DisplayPanel","data-push-button": "PushButton","data-slide-switch": "SlideSwitch",
  "data-center-radius": "Joystick","data-jumper": "Jumper","data-solder-bridge": "SolderBridge","data-zero-ohm-link": "ZeroOhmLink","data-zero-ohm-selector": "ZeroOhmSelector",
  "data-usb": "UsbConnector","data-dc": "DcConnector","data-ethernet": "EthernetConnector","data-radio-module": "RadioModule","data-printed-antenna": "PrintedAntenna",
  "data-gas-sensor": "GasSensor","data-transducer": "UltrasonicTransducer","data-trimmer": "Trimmer","data-push-encoder": "PushEncoder","data-sealed-probe": "SealedProbe",
  "data-membrane": "Membrane","data-membrane-key": "MembraneKey","data-instrument-case": "InstrumentCase","data-ffc-tail": "FfcTail",
}
const groups = new Set(["g","svg","defs","clipPath","mask","title"])

function kindOf(attributes: string) {
  const mounted = / data-mounted-part="(\w+)"/.exec(attributes)?.[1]
  return mounted ?? [...attributes.matchAll(/ (data-[\w-]+)=/g)].flatMap(([,name]) => Object.hasOwn(marks,name) ? [marks[name]] : [])[0]
}

/** The library component drawn at every reference; a shape that belongs to none is an error. */
function trace(markup: string) {
  const calls: string[] = []
  const stack: { ref: string; part?: string; kind?: string }[] = [{ ref: "carrier" }]
  for (const [,closing,tag,attributes,empty] of markup.matchAll(/<(\/?)([\w-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g)) {
    if (closing) {
      stack.pop()
      continue
    }
    const above = stack.at(-1)!
    const ref = / data-(?:ref|reserved|mate|daughter)="([^"]+)"/.exec(attributes)?.[1]
    const here = ref ? { ref,part: / data-part="(\w+)"/.exec(attributes)?.[1],kind: undefined } : { ...above,kind: above.kind ?? kindOf(attributes) }
    if (here.kind && !above.kind) calls.push(here.ref+"["+here.kind+"]")
    if (here.part === "Pin" && ref) calls.push(ref+"[Pin]")
    const printed = tag === "text" && (here.part === "Pin" || !!here.part && / data-(?:feature="label"|post-label)/.test(attributes))
    if (!groups.has(tag) && !here.kind && !printed) throw Error("Drawing outside the component library at "+here.ref+": <"+tag+">")
    if (!empty) stack.push(here)
  }
  return calls.sort()
}

const faces: [folder: string,key: string,layout: BoardLayout][] = [
  ...Object.entries(layouts).map(([key,layout]): [string,string,BoardLayout] => ["boards",key,layout]),
  ...Object.entries(moduleLayouts).map(([key,layout]): [string,string,BoardLayout] => ["modules",key,layout]),
]

const lamps: LiveFeed = { watch: () => () => {},subscribe: () => () => {} }
const uses: [string,Partial<ComponentProps<typeof BoardFace>>][] = [
  ["still",{}],
  ["live",{ lamps,change: () => {} }],
  ["mirrored",{ mirror: true,lamps,change: () => {} }],
  ["prepared names",{ early: true,namesReachable: true,change: () => {} }],
]

describe("board renderers", () => {
  for (const [folder,key,layout] of faces) {
    const inventory: Record<string,string> = JSON.parse(readFileSync(new URL("../data/"+folder+"/"+key+".json",import.meta.url),"utf8"))
    const substrate = ["carrier[PCB]",...layout.soon.map(area => area.ref+"[Soon]")]
    if (key === "open746i-c") substrate.push("Core746I[PCB]","P16[PinHeader]","P17[PinHeader]")
    it(key+" renders the exact registered component at every reference with no other drawing", () => {
      for (const id of layout.models) {
        const parts = Object.entries(inventory).filter(([ref]) => id !== "nucleo-l476rg" || ref !== "C26")
        const expected = [...parts.map(([ref,kind]) => ref+"["+kind+"]"),...substrate].sort()
        for (const [ref,kind] of parts) {
          const temporary = id === "open746i-c" && ref === "base:P15"
          expect.soft(partPolicy(kind)?.status,id+" "+ref).toBe(temporary ? "temporary" : "approved")
        }
        const drawn = (focus: boolean,px: number,rotation: 0 | 90 | 180 | 270,more: typeof uses[number][1]) =>
          trace(renderToStaticMarkup(createElement(BoardFace,{ layout,source: sourceFor(id),rotation,px,focus,states: {},...more })))
        expect.soft(drawn(true,30,0,{}),id+" close up").toEqual(expected)
        for (const [i,[use,more]] of uses.entries()) expect.soft(drawn(false,10,([0,90,180,270] as const)[i],more),`${id} ${use}`).toEqual(expected)
        const far = drawn(true,.48,0,{})
        expect.soft(far.filter(item => !expected.includes(item)),id+" far away").toEqual([])
        expect.soft(new Set(far).size,id+" far away").toBe(far.length)
        expect.soft(far,id+" far away").toEqual(expect.arrayContaining(substrate))
      }
    })
  }

  it("detects unowned content beside a library component", () => {
    expect(trace('<g data-ref="J6" data-part="PinHeader"><g data-header="ICSP"><path d="M0 0Z"/></g></g>')).toEqual(["J6[PinHeader]"])
    for (const extra of ["<path d='M0 0Z'/>","<image/>","<rect/>","<text>pin</text>","<custom/>"])
      expect.soft(() => trace('<g data-ref="J6" data-part="PinHeader"><g data-header="ICSP"></g>'+extra+'</g>'),extra).toThrow(/J6/)
  })
})
