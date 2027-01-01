import { isSmdLed } from "@/schematic/smd-led"
import { readdirSync, readFileSync } from "node:fs"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import { Inductor } from "@/components/field/MountedParts"
import { boardDef, boardLayoutOf, type BoardSpec } from "@/schematic/boards/board-def"
import { printKinds, readLayout, type BoardLayout } from "@/schematic/boards/layout"
import { layouts } from "@/schematic/boards/layouts"
import { bareLayouts } from "@/schematic/boards/bare-layouts"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { admitDef, boardSpecOf } from "@/schematic/boards/seal"
import { mcuSymbol } from "@/schematic/ic-symbol"
import { CATALOGUE } from "@/schematic/catalogue.gen"
import { partPolicies, sharedParts } from "@/schematic/part-library"
import { caseFault, caseSizes } from "@/schematic/part-standard"
import { allDefs, getDef } from "@/schematic/registry"
import type { ComponentDef } from "@/schematic/types"
import { definedTokens, drawingFaults, each, importsOf, paintFaults, parse, partFiles, sizeTables, storyFaults, type Library, type Role, type Sources } from "../lib/library-guard"
import { approvalFaults, ownerApproved } from "../lib/owner-approvals"
import { releasedCode } from "../lib/released/code"

const FIELD = "src/components/field/"
const sources: Sources = new Map((readdirSync("src",{ recursive: true }) as string[]).filter(f => /\.(?:tsx?|css)$/.test(f))
  .map(f => ["src/"+f.replaceAll("\\","/"),readFileSync("src/"+f,"utf8")]))

const roles: Record<Role, string[]> = {
  piece: ["DisplayGlass","FixedLink","HeaderLegend","LedLens","PartLabel","PartShapes","Silkscreen"],
  editor: ["BodyMask","ComponentFrame","ComponentView","DotField","FieldCanvas","FieldToolbar","IcSymbol","MeasureLayer","NameVeils","NetVoltageLayer","PinLayer","SelectionLayer","SoonEditor","TextCanvas","WireLayer"],
  page: ["ConnectorPreview","PCBPreview","PinPreview","PrintPreview","PrintSample"],
  picture: ["board/board-picture"],
}
const library: Library = {
  parts: partPolicies,
  others: Object.fromEntries(Object.entries(roles).flatMap(([role,files]) => files.map(file => [file,role as Role]))),
}
const files = partFiles(sources,library)
const withFile = (file: string, text: string): Sources => new Map([...sources,[file,text]])
const faultsWith = (file: string, text: string) => drawingFaults(withFile(file,text),library)
const board = (text: string) => faultsWith(FIELD+"board/Extra.tsx",text)

describe("a part, a board and their pieces are drawn in one place", () => {
  it("and nothing in the tree breaks it", () => {
    expect(drawingFaults(sources,library)).toEqual([])
    expect(files.size).toBe(Object.keys(partPolicies).length-printKinds.length)
  })

  const refused: [string,[string,string,RegExp][]][] = [
    ["a drawing imported from elsewhere",[
      ["a component from a relative path",'import { NetduinoHeader } from "../NetduinoHeader"\nexport const Extra = () => <NetduinoHeader />',/no library part|NetduinoHeader/],
      ["a drawing piece without its part",'import { LedLens } from "../LedLens"\nexport const Extra = () => <LedLens />',/LedLens.*no library part/],
      ["a page's preview",'import { PinPreview } from "@/components/field/PinPreview"\nexport const Extra = () => <PinPreview />',/PinPreview.*no library part/],
      ["a whole file of drawings",'import * as icons from "@/schematic/icons"\nexport const Extra = () => <icons.ChipIcon />',/icons\.tsx.*no library part/],
      ["a drawing renamed on import",'import { LedLens as Jumper } from "../LedLens"\nexport const Extra = () => <Jumper />',/LedLens/],
      ["a drawing loaded later",'const load = () => import("../LedLens")\nexport const Extra = () => null',/LedLens/],
      ["a drawing from a computed path",'const load = (name: string) => import("../"+name)\nexport const Extra = () => null',/computed path/],
      ["an icon package",'import { Cpu } from "lucide-react"\nexport const Extra = () => <Cpu />',/lucide-react/],
      ["an SVG file",'import chip from "./chip.svg"\nexport const Extra = () => <g>{chip}</g>',/chip\.svg/],
      ["a stylesheet",'import "./extra.css"\nexport const Extra = () => <g />',/extra\.css/],
    ]],
    ["shapes and tags of its own",[
      ["raw shapes",'export const Extra = () => <g><path d="M0 0h9" /></g>',/draws <path>/],
      ["a tag kept in a constant",'const Extra1 = "rect"\nexport const Extra = () => <Extra1 width={9} />',/draws <rect>/],
      ["a tag chosen between two",'import { Pin } from "../Pin"\nexport const Extra = ({ on }: { on: boolean }) => { const Any = on ? Pin : "circle"; return <Any /> }',/draws <circle>/],
      ["a tag from a variable that can change",'let Any = "g"\nexport const Extra = () => <Any />',/<Any>, which the check cannot follow/],
      ["a tag handed over as a setting",'export const Extra = ({ Icon }: { Icon: string }) => <Icon />',/<Icon>, which the check cannot follow/],
      ["a tag from a table",'const table = { a: "rect" }\nexport const Extra = () => <table.a />',/<table\.a>, which the check cannot follow/],
      ["an icon of the catalogue",'export const Extra = ({ meta }: { meta: any }) => { const Icon = meta.icon; return <Icon /> }',/<Icon>, which the check cannot follow/],
      ["a tag nobody declares",'export const Extra = () => <Chip />',/<Chip>, which the check cannot follow/],
      ["a marker or another plain element",'export const Extra = () => <marker id="m" />',/draws <marker>/],
      ["an element of its own",'export const Extra = () => <my-chip />',/draws <my-chip>/],
    ]],
    ["elements and markup made by hand",[
      ["React under another name",'import * as R from "react"\nexport const Extra = () => R.createElement("path")',/by hand/],
      ["React reached by a string",'import * as R from "react"\nexport const Extra = () => R["createElement"]("path")',/by hand/],
      ["React taken apart",'import * as R from "react"\nconst { createElement: h } = R\nexport const Extra = () => h("path")',/by hand/],
      ["raw markup under a quoted key",'export const Extra = ({ svg }: { svg: string }) => <g {...{ "dangerouslySetInnerHTML": { __html: svg } }} />',/dangerouslySetInnerHTML/],
      ["innerHTML by a string",'export const fill = (g: Element) => { g["innerHTML"] = "<path/>" }',/innerHTML/],
      ["createElement",'import { createElement as h } from "react"\nexport const Extra = () => h("path")',/by hand/],
      ["React.createElement",'import * as React from "react"\nexport const Extra = () => React.createElement("path")',/by hand/],
      ["raw markup",'export const Extra = ({ svg }: { svg: string }) => <g dangerouslySetInnerHTML={{ __html: svg }} />',/dangerouslySetInnerHTML/],
      ["raw markup in a spread",'export const Extra = ({ svg }: { svg: string }) => <g {...{ dangerouslySetInnerHTML: { __html: svg } }} />',/dangerouslySetInnerHTML/],
      ["innerHTML",'export const fill = (g: Element) => { g.innerHTML = "<path/>" }',/innerHTML/],
      ["elements added to the page",'export const fill = (g: Element) => g.appendChild(document.createElementNS("http://www.w3.org/2000/svg","path"))',/appendChild|createElementNS/],
    ]],
  ]
  it.each(refused)("a board refuses %s", (_,cases) => {
    for (const [what,text,message] of cases) expect.soft(board(text).join("\n"),what).toMatch(message)
  })

  it("a new drawing beside the library has to become a part", () => {
    expect(faultsWith(FIELD+"Relay.tsx",'export const Relay = () => <rect width={9} height={9} />').join()).toMatch(/Relay\.tsx draws <rect>.*part-library\.ts/)
    const jumper = FIELD+"Jumper.tsx"
    expect(faultsWith(jumper,sources.get(jumper)+"\nexport function Relay() { return <rect /> }").join()).toMatch(/also exports Relay/)
    expect(faultsWith(jumper,sources.get(jumper)+"\nexport const LED = () => <rect />").join()).toMatch(/also exports LED/)
    expect(faultsWith(FIELD+"relays.ts",'export { LedLens } from "./LedLens"').join()).toMatch(/passes on/)
  })

  it("a new file cannot hide its drawing behind a name", () => {
    expect(faultsWith(FIELD+"Relay.tsx",'const Case = "rect"\nexport const Relay = () => <Case width={9} />').join()).toMatch(/Relay\.tsx draws <rect>/)
    expect(faultsWith(FIELD+"Relay.tsx",'export const Relay = ({ Case }: { Case: string }) => <Case width={9} />').join()).toMatch(/<Case>, which the check cannot follow/)
  })

  it("a part names every part it draws, and no other", () => {
    const fuse = FIELD+"Trimmer.tsx"
    expect(faultsWith(fuse,'import { SmdLed } from "./SmdLed"\n'+sources.get(fuse)).join()).toMatch(/Trimmer draws SmdLed inside itself/)
    expect(faultsWith(fuse,'import { ComponentView } from "./ComponentView"\n'+sources.get(fuse)).join()).toMatch(/ComponentView.*no library part/)
    const alone: Library = { ...library,parts: { ...library.parts,Trimmer: { requires: ["Pin"] } } }
    expect(drawingFaults(sources,alone).join()).toMatch(/Trimmer requires Pin but does not draw it/)
  })

  it("the list of other drawing files keeps no entry nobody needs", () => {
    const longer: Library = { ...library,others: { ...library.others,Relay: "piece",Jumper: "piece" } }
    expect(drawingFaults(sources,longer).join()).toMatch(/Relay\.tsx no longer needs its place/)
    expect(drawingFaults(sources,longer).join()).toMatch(/Jumper\.tsx, which is no library part/)
  })
})

describe("assemblies", () => {
  it("every assembly uses the field board, with its own contacts and full fitted previews", () => {
    const view = FIELD+"BoardView.tsx"
    const face = FIELD+"board/BoardFace.tsx"
    const preview = "src/components/parts/PartFacts.tsx"
    const story = "src/docs/BoardAssembly.tsx"
    const picture = FIELD+"board/board-picture.tsx"
    const component = FIELD+"ComponentView.tsx"
    const pins = FIELD+"PinLayer.tsx"
    const uses = new Map<string, Set<string>>()
    const named = /BoardFace|BoardView|BoardPreview|BoardAssembly|ComponentView|useViewport|StagedBoard|SymbolPreview|fullDetail|fieldDetail/
    const faceUsers: string[] = [], zoomed: string[] = []
    for (const [file,text] of sources) {
      if (!/\.tsx?$/.test(file) || !named.test(text)) continue
      const imports = importsOf(file,text,sources)
      if (imports.some(({ from }) => from === face)) faceUsers.push(file)
      if (file === preview || file === picture) zoomed.push(...imports.filter(({ from,names,whole }) => from === FIELD+"detail.ts" && (whole || names.includes("fieldDetail"))).map(() => file))
      const calls = new Set<string>()
      each(parse(file,text), node => {
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) calls.add(node.tagName.getText())
        if (ts.isCallExpression(node)) calls.add(node.expression.getText())
        if (ts.isPropertyAccessExpression(node)) calls.add(node.expression.getText())
      })
      uses.set(file,new Set(imports.flatMap(({ from,names }) => names.filter(name => calls.has(name)).map(name => from+"#"+name))))
    }
    expect.soft(faceUsers,"the board face is private to the board view").toEqual([view])
    expect.soft(zoomed,"a preview must not derive its detail from the zoom").toEqual([])
    const draws = (host: string, owner: string, name: string) =>
      expect.soft(uses.get(host)?.has(owner+"#"+name),host+" must use "+name+" from "+owner).toBe(true)
    for (const name of ["BoardAssembly","ModuleAssembly"]) {
      draws(FIELD+name+".stories.tsx",story,"BoardAssembly")
      draws(FIELD+name+".stories.tsx",story,"Example")
    }
    for (const host of ["BoardBracket.stories","BoardLine.stories","OpenHeaderBoard","PCBPreview","PinPreview","PushButton.stories","SmdLed.stories"]) {
      draws(FIELD+host+".tsx",story,"BoardPreview")
    }
    for (const host of ["DotField","GhostLayer","IcSymbol"]) draws(FIELD+host+".tsx",component,"ComponentView")
    for (const host of [component,story,picture]) draws(host,view,"BoardView")
    for (const host of [story,FIELD+"DotField.tsx"]) {
      draws(host,FIELD+"use-viewport.ts","useViewport")
      draws(host,"src/schematic/use-schematic.ts","useSchematic")
    }
    draws(FIELD+"export-image.ts",picture,"StagedBoard")
    draws("src/components/palette/PartCard.tsx",preview,"SymbolPreview")
    draws("src/components/parts/PartTab.tsx",preview,"SymbolPreview")
    draws(view,face,"BoardFace")
    draws(view,pins,"PartContacts")
    draws(preview,FIELD+"GhostLayer.tsx","PartDrawing")
    for (const host of [preview,picture]) draws(host,FIELD+"detail.ts","fullDetail")
  })
})

describe("paint and lettering come from the design tokens", () => {
  const tokens = definedTokens(sources)
  const painted = [...new Set([...files.values(),...[...sources.keys()].filter(f => f.startsWith(FIELD+"board/")),...roles.piece.map(f => FIELD+f+".tsx")])]
  const styles = painted.flatMap(file => importsOf(file,sources.get(file)!,sources).map(i => i.from).filter(f => f.endsWith(".css")))

  it("in every part, piece and board", () => {
    expect(painted.length).toBeGreaterThan(30)
    expect(styles.length).toBeGreaterThan(0)
    expect([...painted,...styles].flatMap(file => paintFaults(file,sources.get(file)!,tokens))).toEqual([])
  })

  const untokened = [
    '<path fill="#1b5e20" />','<path fill="green" />','<path stroke="rgb(1 2 3)" />','<path fill={on ? "red" : "none"} />','<g style={{ color: "tomato" }} />',
    '<path className="fill-emerald-500" />','<path className={`stroke-red-${n}00 fill-sky-500`} />','<path className="fill-[#123456]" />','<text fontFamily="Arial" />',
    '<text className="font-serif" />','<path fill="oklch(0.5 0.1 200)" />','<path fill="var(--my-green)" />','<path fill="var(--color-emerald-500)" />',
  ]
  it("refuses a colour or a font that is no token", () => {
    for (const jsx of untokened) expect.soft(paintFaults("x.tsx","export const X = ({ on, n }: any) => "+jsx,tokens),jsx).not.toEqual([])
  })

  it("keeps the marking of a plain moulded block readable in both themes", () => {
    const svg = renderToStaticMarkup(createElement(Inductor,{
      name: "L2",width: 6.86,height: 6.47,angle: 0,mirror: false,color: "Auto",tier: "full",core: "None",print: { first: "100" },
    }))
    const token = (feature: string) => new RegExp(`<[^>]*data-feature="${feature}"[^>]*>`).exec(svg)![0].match(/ fill="var\((--[a-z-]+)\)"/)![1]
    const css = sources.get("src/index.css")!
    for (const theme of [":root",".dark"]) {
      const block = css.slice(css.indexOf(theme+" {"))
      const lightness = (name: string) => Number(new RegExp(name+": oklch\\(([\\d.]+)").exec(block)![1])
      expect.soft(Math.abs(lightness(token("print"))-lightness("--secondary")),theme).toBeGreaterThan(.6)
    }
  })

  it("refuses a colour or a font in a stylesheet, and lets the tokens and masks through", () => {
    expect(paintFaults("x.css",".x { fill: green }",tokens)).toHaveLength(1)
    expect(paintFaults("x.css",".x { font-family: Arial }",tokens)).toHaveLength(1)
    for (const fine of ['<path fill="var(--foreground)" stroke="none" />','<mask id="m"><path fill="white" /></mask>','<text fontFamily="var(--font-mono)" />','<Part color="Auto" />'])
      expect.soft(paintFaults("x.tsx","export const X = () => "+fine,tokens),fine).toEqual([])
  })
})

describe("a part has its page, controls and tests before a board can use it", () => {
  const general = /^(?:board-renderers|module-gate)\.test\.ts$/
  const suites = ["looks","parts"].flatMap(area => readdirSync("tests/"+area).filter(f => f.endsWith(".test.ts") && !general.test(f)).map(f => readFileSync(`tests/${area}/${f}`,"utf8")))
  const tested = (name: string) => suites.some(text => new RegExp("\\b"+name+"\\b").test(text))

  it.each(Object.entries(sharedParts))("in the library, for every part of %s", (group,names) => {
    for (const name of names) {
      expect.soft(storyFaults(name,group,sources,files),name).toEqual([])
      expect.soft(tested(name),`${name} is named in no test under tests/looks or tests/parts: test its drawing and limits there`).toBe(true)
      expect.soft(files.has(name) || printKinds.includes(name),`${name} has no component file`).toBe(true)
    }
  })

  const file = FIELD+"Trimmer.stories.tsx"
  const page = sources.get(file)!
  const pages: [string,string | undefined,RegExp][] = [
    ["no page",undefined,/no Storybook page/],
    ["a page in another group",page.replace("Field/Controls/Trimmer","Field/Contacts/Trimmer"),/instead of Field\/Controls\/Trimmer/],
    ["no Playground",page.replace("export const Playground","export const Sample"),/Playground/],
    ["a Playground alone",page.replace(/export const (?!Playground)/g,"const "),/no example/],
    ["no controls",page.replace("argTypes:","unused:"),/no controls/],
    ["empty controls",'import { Trimmer } from "./Trimmer"\nconst meta = preview.meta({ title: "Field/Controls/Trimmer", component: Trimmer, args: { a: 1 }, argTypes: {} })\nexport const Playground = meta.story({})\nexport const Other = meta.story({})',/no controls/],
    ["an empty spread in place of settings",'import { Trimmer } from "./Trimmer"\nconst meta = preview.meta({ title: "Field/Controls/Trimmer", component: Trimmer, ...{} })\nexport const Playground = meta.story({})\nexport const Other = meta.story({})',/no starting values[\s\S]*no controls/],
    ["a spread without controls",'import { Trimmer } from "./Trimmer"\nconst shared = { args: { a: 1 } }\nconst meta = preview.meta({ title: "Field/Controls/Trimmer", component: Trimmer, ...shared })\nexport const Playground = meta.story({})\nexport const Other = meta.story({})',/no controls/],
    ["settings that are only empty spreads",'import { Trimmer } from "./Trimmer"\nconst none = {}\nconst meta = preview.meta({ title: "Field/Controls/Trimmer", component: Trimmer, args: { a: 1 }, argTypes: { ...none } })\nexport const Playground = meta.story({})\nexport const Other = meta.story({})',/no controls/],
    ["a spread nobody can follow",'import { Trimmer } from "./Trimmer"\nconst meta = preview.meta({ title: "Field/Controls/Trimmer", component: Trimmer, ...unknown })\nexport const Playground = meta.story({})\nexport const Other = meta.story({})',/no controls/],
    ["another part on the page",'import { Pin } from "./Pin"\nconst meta = preview.meta({ title: "Field/Controls/Trimmer", component: Pin, args: { a: 1 }, argTypes: { a: { control: "text" } } })\nexport const Playground = meta.story({})\nexport const Other = meta.story({})',/never draws the part/],
  ]
  it("reports a page that lacks what the library asks for", () => {
    for (const [what,text,message] of pages) {
      const changed = new Map(sources)
      if (text === undefined) changed.delete(file)
      else changed.set(file,text)
      expect.soft(storyFaults("Trimmer","Controls",changed,files).join("\n"),what).toMatch(message)
    }
  })

  it("reports a part nobody tests", () => expect(tested("Relay"+"Coil")).toBe(false))
})

describe("only the owner approves a part", () => {
  it("and every part of the library stands on his list with its status", () => {
    expect(approvalFaults()).toEqual([])
    expect([...new Set(ownerApproved)]).toHaveLength(ownerApproved.length)
  })

  const unapproved: [string,Record<string,{ status: "approved" | "candidate" | "temporary" }>,RegExp][] = [
    ["a new part that approves itself",{ ...partPolicies,Relay: { status: "approved" } },/Relay is marked approved, but the owner's approval is needed/],
    ["a temporary part made permanent",{ ...partPolicies,TemporaryRibbon: { status: "approved" } },/TemporaryRibbon is marked approved, but the owner's approval is needed/],
    ["a new candidate on no list",{ ...partPolicies,Relay: { status: "candidate" } },/Relay is candidate: .*on no list/],
    ["an approved part taken back",{ ...partPolicies,Pin: { status: "candidate" } },/Pin is candidate: .*stands there as approved/],
    ["a name left after its part is gone",Object.fromEntries(Object.entries(partPolicies).filter(([name]) => name !== "Pin")),/Pin is on the owner's list but not in part-library/],
  ]
  it("reports a status the owner did not give", () => {
    for (const [what,policies,message] of unapproved) expect.soft(approvalFaults(policies),what).toEqual([expect.stringMatching(message)])
  })
})

describe("a board or a module comes from a registered layout", () => {
  const registered = new Set<BoardLayout>([...Object.values(layouts),...Object.values(moduleLayouts),...Object.values(bareLayouts)])
  const strays = (defs: readonly ComponentDef[]) => defs.filter(def => {
    const layout = boardLayoutOf(def)
    return layout && !registered.has(layout)
  }).map(def => def.id)
  const nano = getDef("arduino-nano")!
  const make = (layout: BoardLayout = layouts["arduino-nano"], spec: BoardSpec = boardSpecOf(nano)!) => boardDef(layout,spec)

  it("listed in layouts.ts, module-layouts.ts or bare-layouts.ts", () => {
    expect(strays(allDefs())).toEqual([])
    const computed = readLayout({ ...structuredClone(layouts["arduino-nano"]),height: layouts["arduino-nano"].height+0 })
    expect(strays([make(computed)])).toEqual(["arduino-nano"])
  })

  const redrawn: [string,(def: ComponentDef) => unknown][] = [
    ["a shape added to its body",def => def.body.push({ type: "circle",cx: 1,cy: 1,r: 3 })],
    ["a changed shape",def => Object.assign(def.body[0],{ fill: "chip" })],
    ["a moved pin",def => Object.assign(def.pins[0],{ x: 99 })],
    ["a part added by hand",def => def.parts.push(def.parts[0])],
  ]
  it("and cannot be redrawn afterwards", () => {
    for (const [what,change] of redrawn) expect.soft(() => change(make()),what).toThrow(TypeError)
  })

  const beside: [string,Partial<ComponentDef>][] = [
    ["a readout",{ meter: { x: 1,y: 1,read: "voltage",unit: "V" } }],
    ["a chip symbol",{ ic: { frame: { x: 0,y: 0,w: 1,h: 1 } } as never }],
    ["its own body",{ body: [{ type: "path",d: "M0 0h9" }] }],
  ]
  it("nor given a drawing beside its layout", () => {
    for (const [what,extra] of beside) expect.soft(() => admitDef({ ...make(),...extra }),what).toThrow(/boardDef/)
  })

  const stated: [string,Record<string,unknown>][] = [
    ["a readout",{ meter: { x: 1,y: 1,read: "voltage",unit: "V" } }],
    ["a chip symbol and its pin numbers",{ ic: getDef("atmega328p")!.ic }],
    ["its own body",{ body: [{ type: "path",d: "M0 0h9" }] }],
    ["a size",{ width: 9 }],
    ["header pads of its own",{ assembly: { headers: {} } }],
    ["a drawing nobody has thought of yet",{ hologram: true }],
    ["a field without a name",{ "": 0 }],
    ["a field under a symbol",{ [Symbol("art")]: 0 }],
  ]
  it("nor given a drawing in the specification it is built from", () => {
    for (const [what,extra] of stated) {
      const [key] = Reflect.ownKeys(extra)
      expect.soft(() => make(undefined,{ ...boardSpecOf(nano)!,...extra } as BoardSpec),what).toThrow(`arduino-nano may not state its ${key === "" ? '""' : String(key)}:`)
      expect.soft(() => make(undefined,{ ...boardSpecOf(nano)!,...extra,ic: getDef("atmega328p")!.ic } as BoardSpec),what).toThrow("arduino-nano may not state its")
    }
  })

  it("nor given a field without a name or under a symbol once it is built", () => {
    for (const key of ["",Symbol("art")]) expect.soft(() => admitDef({ ...make(),[key]: 0,ic: getDef("atmega328p")!.ic } as ComponentDef),String(key)).toThrow(/boardDef/)
  })

  it("nor given a field through what it inherits", () => {
    expect(() => admitDef(Object.assign(Object.create({ ic: getDef("atmega328p")!.ic }) as object,make()) as ComponentDef)).toThrow(/boardDef/)
  })

  it("while a datasheet may be attached later, and no other key", () => {
    const late = make()
    late.datasheet = { ...late.datasheet } as ComponentDef["datasheet"]
    expect(admitDef(late)).toBe(late)
    const sealedKeys = Object.keys(make()).filter(key => key !== "datasheet") as (keyof ComponentDef)[]
    expect(sealedKeys.length).toBeGreaterThan(8)
    for (const key of [...sealedKeys,"meter","ic","notes"])
      expect.soft(() => admitDef({ ...make(),[key]: { late: true } } as unknown as ComponentDef),key).toThrow(/boardDef/)
  })

  it("and prints only what the library can print", () => {
    const { print: _,...rest } = structuredClone(layouts["arduino-nano"])
    const printed = (print: object) => () => readLayout({ ...rest,print: [print] })
    expect(printed({ kind: "BoardText",text: "NANO",x: 5,y: 5,size: 1.2 })).not.toThrow()
    for (const kind of [...Object.keys(partPolicies).filter(name => !printKinds.includes(name)),"Picture","constructor"])
      expect.soft(printed({ kind,x: 5,y: 5,text: "x",size: 1.2 }),kind).toThrow(/Unknown board print/)
    expect(printed({ kind: "BoardText",legend: "Nano J1-4",x: 5,y: 5,angle: 90 }),"a legend has a fixed angle").toThrow(/Unexpected assembly fields/)
    expect(printed({ kind: "BoardLogo",logo: "mine",x: 5,y: 5 })).toThrow(/Unknown board print/)
  })
})

describe("retired boards", () => {
  it("definitions of retired boards stand in only while an old schematic is moved over", () => {
    const users = (all: Sources) => [...all].filter(([file,text]) => /registry|import\(/.test(text) && importsOf(file,text,all).some(i => i.names.includes("withStandIns") || i.whole && i.from === "src/schematic/registry.ts")).map(([file]) => file)
    expect(users(sources)).toEqual(["src/schematic/migrate-boards.ts"])
    for (const text of ['import { withStandIns } from "@/schematic/registry"','import { withStandIns as swap } from "./registry"','import * as registry from "./registry"'])
      expect.soft(users(withFile("src/schematic/extra.ts",text)),text).toContain("src/schematic/extra.ts")
  })
})

const known = new Set((await releasedCode()).allDefs().map(def => def.id))

describe("nothing new is drawn by hand", () => {
  const bareChips = new Set(["stm32f407zg","stm32f446re","stm32f767zi","stm32l476rg","rp2350a","rp2354a","bl616","m0s","w25q128jv","w25q64jv","w25q32jv","w25q16jv","rm2","esp-01","esp-01s","esp-12e","74ls00","74ls04","74ls08","74ls32","74ls47","74ls74","74ls76","74ls86","74ls90","74ls93"])
  const handDrawn = (defs: readonly ComponentDef[]) => defs.filter(def => !boardLayoutOf(def) && !known.has(def.id) && !(def.ic && bareChips.has(def.id))).map(def => def.id)

  it("so every part added after v1.54.1 is placed from a layout", () => {
    expect(known.size).toBeGreaterThan(100)
    expect(handDrawn(allDefs()),"Build it with boardDef from a layout of library parts. A bare chip needs the owner's decision.").toEqual([])
    expect(CATALOGUE.filter(entry => !entry.retired)).toHaveLength(allDefs().length)
  })

  it.each(["esp-01","esp-01s","esp-12e"])("%s uses the complete MCU symbol without custom artwork", id => {
    const def = getDef(id)!
    const large = id === "esp-12e"
    const symbol = mcuSymbol({
      title: def.name, subtitle: large ? "ESP8266EX · 4 MB" : "ESP8266EX · 1 MB", width: large ? 10 : 9,
      left: [{ names: ["VCC"] },{ names: ["GND"] },{ names: ["EN","RST"] },
        ...large ? [{ names: ["ADC"] },{ names: ["CS0","MISO","MOSI","SCLK","IO9","IO10"] }] : []],
      right: [{ names: ["TXD","RXD"] },...large ? [{ names: ["IO0","IO2","IO15"] },{ names: ["IO4","IO5","IO12","IO13","IO14","IO16"] }] : [{ names: ["IO0","IO2"] }]],
      pin: name => ({ id: name, connectorPin: def.pins.find(pin => pin.id === name)!.connectorPin }),
    })
    expect(def.body).toEqual(symbol.body)
    expect(def.ic).toEqual(symbol.ic)
    expect(def.parts.filter(part => !isSmdLed(part))).toEqual([])
  })

  it("and a module passed off as a chip or a display is reported", () => {
    const body: ComponentDef["body"] = [{ type: "rect",x: 0,y: 0,w: 9,h: 9,fill: "board" }]
    for (const category of ["ics","displays","input"] as const)
      expect.soft(handDrawn([{ ...getDef("servo-sg90")!,id: "gy-521",category,body }]),category).toEqual(["gy-521"])
  })
})

describe("case sizes live in one catalogue", () => {
  const fed: Record<string,keyof typeof caseSizes> = {
    "src/schematic/display-panel.ts displayPanels": "DisplayPanel","src/schematic/slide-switch.ts slideCases": "SlideSwitch",
    "src/schematic/push-button.ts buttonPackages": "PushButton","src/schematic/trimmer.ts trimmerPackages": "Trimmer","src/schematic/ic-package.ts icPackageExamples": "IcPackage",
  }
  type Sized = { width: number; height: number; pins?: number; layout?: string }
  const isSized = (row: unknown): row is Sized => !!row && typeof row === "object" && ["width","height"].every(side => typeof (row as Record<string,unknown>)[side] === "number")
  const code = [...sources].filter(([file]) => /^src\/(?:schematic|components|docs)\/.*\.tsx?$/.test(file) && !/stories|former-boards|\/examples|\/(?:exam|logic|timers|buzzers|metronome)\.ts$/.test(file))

  const fromSource = (value: unknown) => Object.values<unknown>(caseSizes).includes(value)
  const wholePart = (row: Sized) => "id" in row && CATALOGUE.some(entry => entry.id === row.id && entry.width === row.width && entry.height === row.height)
  const caseRows = (value: unknown) => !value || typeof value !== "object" || fromSource(value) ? [] : Object.values(value).filter(row => isSized(row) && !wholePart(row)) as Sized[]

  it("and every other table of sizes agrees with it", async () => {
    const found = new Map<string,Sized[]>()
    for (const [file] of code.filter(([file]) => /^src\/schematic\/[\w-]+\.ts$/.test(file))) {
      const module: Record<string,unknown> = await import("../../"+file)
      for (const [name,value] of Object.entries(module)) {
        const rows = caseRows(value)
        if (rows.length >= 2) found.set(file+" "+name,rows)
      }
    }
    expect([...found.keys()].sort(),"Put a new case into caseSizes in part-standard.ts").toEqual(Object.keys(fed).sort())
    for (const [table,rows] of found) for (const row of rows) expect.soft(caseFault(fed[table],{ width: row.width,height: row.height,pins: row.pins,layout: row.layout }),table).toBeUndefined()
  })

  it("while the catalogue under another name is no second table, and a copy of it is", () => {
    expect(caseRows(caseSizes.Membrane)).toEqual([])
    expect(caseRows({ ...caseSizes.Membrane })).toHaveLength(Object.keys(caseSizes.Membrane).length)
    expect(caseRows(CATALOGUE)).toEqual([])
    const [part] = CATALOGUE, strange = [{ width: 7,height: 7 },{ ...part,id: "SOIC-8" },{ ...part,width: part.width+1 }]
    expect(caseRows([...CATALOGUE,...strange])).toEqual(strange)
  })

  it("and no file keeps a private one", () => {
    const hidden = code.filter(([file]) => file !== "src/schematic/part-standard.ts").flatMap(([file,text]) => sizeTables(file,text).map(name => file+" "+name))
    expect(hidden.filter(table => !Object.hasOwn(fed,table))).toEqual([])
    expect(sizeTables("x.ts",'const soic = { "SOIC-8": { width: 4.9, height: 6 }, "SOIC-14": { width: 8.65, height: 6 } }')).toEqual(["soic"])
    expect(sizeTables("x.ts",'const sizes = { small: { w: 1, h: 2 }, large: { w: 3, h: 4 } } as const')).toEqual(["sizes"])
  })
})
