import { existsSync, readFileSync } from "node:fs"
import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it, vi } from "vitest"
import type { LiveFeed } from "@/components/field/live-feed"
import { layouts } from "@/schematic/boards/layouts"
import type { BoardLayout } from "@/schematic/boards/layout"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { sourceFor } from "@/schematic/boards/model"
import { partPolicies, partPolicy } from "@/schematic/part-library"

const fed: { name: string; feed: unknown }[] = []
const stand = (name: string) => [name,(props: { lamps?: unknown; feed?: unknown }) => {
  fed.push({ name,feed: props.lamps ?? props.feed })
  return "["+name+"]"
}]
const names = Object.keys(partPolicies)
const alone = (name: string) => existsSync(new URL("../../src/components/field/"+name+".tsx",import.meta.url))
for (const name of names.filter(alone)) vi.doMock("@/components/field/"+name,() => Object.fromEntries([stand(name)]))
vi.doMock("@/components/field/MountedParts",() => Object.fromEntries(names.filter(name => !alone(name)).map(stand)))
const { BoardFace } = await import("@/components/field/board/BoardFace")

function trace(markup: string) {
  const stack: string[] = []
  const calls: string[] = []
  for (const token of markup.match(/<[^>]+>|\[\w+\]|[^<[]+/g) ?? []) {
    if (/^<g[ >]/.test(token)) {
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

const lamps: LiveFeed = { watch: () => () => {},subscribe: () => () => {} }
const uses: [string,Partial<ComponentProps<typeof BoardFace>>][] = [
  ["still",{}],
  ["live",{ lamps,change: () => {},contacts: false }],
  ["mirrored",{ mirror: true,lamps,change: () => {} }],
  ["prepared names",{ early: true,namesReachable: true,showcase: true,change: () => {} }],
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
    for (const [use,more] of uses) for (const rotation of [0,90,180,270] as const) for (const [focus,px] of [[false,10],[true,30],[true,.48]] as const) {
      const selected = focus
      const image = renderToStaticMarkup(createElement(BoardFace,{ layout,source:sourceFor(id),rotation,px,focus,selected,
        pick:() => {}, select:() => {}, states:{},...more }))
      const actual = trace(image)
      const expected = [...parts,...substrate].sort()
      if (px > 1) expect(actual,use).toEqual(expected)
      else {
        expect(actual.filter(item => !expected.includes(item))).toEqual([])
        expect(new Set(actual).size).toBe(actual.length)
        expect(actual).toEqual(expect.arrayContaining(substrate))
      }
    }
  })
}

it("every part that shows a live value gets the feed of its board", () => {
  const showing = new Set(["SmdLed","AddressableLed","DisplayPanel"]), seen = new Set<string>()
  for (const [,,layout] of faces) {
    fed.length = 0
    renderToStaticMarkup(createElement(BoardFace,{ layout,source: sourceFor(layout.models[0]),rotation: 0,px: 30,focus: true,selected: false,pick: () => {},select: () => {},states: {},lamps }))
    for (const { name,feed } of fed.filter(part => showing.has(part.name))) {
      seen.add(name)
      expect.soft(feed,layout.models[0]+" "+name).toBe(lamps)
    }
  }
  expect([...seen].sort()).toEqual([...showing].sort())
})

it.each(["<path d='M0 0Z'/>","<image/>","<rect/>","<text>pin</text>","manual caption","<custom/>"])(
  "detects unowned content left after removing every library renderer: %s", extra => {
    expect(() => trace('<g data-ref="J6">[PinHeader]'+extra+'</g>')).toThrow(/J6/)
  })
