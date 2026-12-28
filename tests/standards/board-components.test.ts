import { existsSync, readdirSync, readFileSync } from "node:fs"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import { layouts } from "@/schematic/boards/layouts"
import { bareLayouts } from "@/schematic/boards/bare-layouts"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { boardLayoutOf } from "@/schematic/boards/seal"
import { getDef } from "@/schematic/registry"
import { readBoard, sourceFor } from "@/schematic/boards/model"
import { fieldGroups, partPolicies, partPolicy } from "@/schematic/part-library"

const field = new URL("../../src/components/field/",import.meta.url)
const boards = new URL("../../src/schematic/boards/",import.meta.url)
const renderers = readdirSync(new URL("board/",field)).filter(file => file.endsWith(".tsx"))
const parse = (text: string) => ts.createSourceFile("board.tsx",text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)

function literal(node: ts.Node): boolean {
  if (ts.isObjectLiteralExpression(node)) return node.properties.every(p =>
    ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name) && literal(p.initializer))
  if (ts.isArrayLiteralExpression(node)) return node.elements.every(literal)
  if (ts.isPrefixUnaryExpression(node)) return node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)
  return ts.isStringLiteral(node) || ts.isNumericLiteral(node) || node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword
}

function dataOnly(text: string) {
  const nodes = parse(text).statements
  const [from,decl] = nodes
  return nodes.length === 2 && ts.isImportDeclaration(from) && ['"./layout"','"../layout"'].includes(from.moduleSpecifier.getText()) &&
    ts.isExportAssignment(decl) && ts.isCallExpression(decl.expression) && decl.expression.expression.getText() === "readLayout" &&
    decl.expression.arguments.length === 1 && ts.isSatisfiesExpression(decl.expression.arguments[0]) &&
    literal(decl.expression.arguments[0].expression)
}

function foreignDrawing(text: string) {
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText()
      const bareCanvas = tag === "svg" && node.attributes.properties.every(p => ts.isJsxAttribute(p) && p.name.getText() === "xmlns")
      if (/^[a-z][\w-]*$/.test(tag) && tag !== "g" && !bareCanvas) found.push("<"+tag+">")
      if (node.attributes.properties.some(p => ts.isJsxAttribute(p) && ["dangerouslySetInnerHTML","ref"].includes(p.name.getText()) && tag === "g")) found.push(tag+" escape")
    }
    if (ts.isImportDeclaration(node)) {
      const path = (node.moduleSpecifier as ts.StringLiteral).text
      if (/\.(?:css|svg|png)$/.test(path)) found.push(path)
      const names = node.importClause?.namedBindings
      if (path === "react" && names && ts.isNamedImports(names)) for (const item of names.elements)
        if (["createElement","cloneElement"].includes((item.propertyName ?? item.name).text)) found.push(item.name.text)
      if (path.startsWith("@/components/") && names && ts.isNamedImports(names) && !node.importClause!.isTypeOnly) for (const item of names.elements) {
        const name = (item.propertyName ?? item.name).text
        if (!item.isTypeOnly && /^[A-Z]/.test(name) && !partPolicy(name)) found.push(name)
      }
    }
    node.forEachChild(visit)
  }
  visit(parse(text))
  return found
}

describe("board and module sources", () => {
  it("every layout file is nothing but placement data", () => {
    const files = [...Object.keys(layouts),...Object.keys(moduleLayouts).map(id => "modules/"+id),...Object.keys(bareLayouts).map(id => "bare/"+id)]
    expect(files.filter(id => !dataOnly(readFileSync(new URL(id+".ts",boards),"utf8")))).toEqual([])
  })

  it("the check for placement data refuses code", () => {
    const wrap = (value: string) => 'import { readLayout, type BoardLayout } from "./layout"\nexport default readLayout('+value+' satisfies BoardLayout)'
    expect(dataOnly(wrap("{ a: [1,-2,\"b\",true] }"))).toBe(true)
    for (const value of ["draw()","{...part}","{get x(){return 1}}","{paint: () => null}","{[key]: 1}","[...extra]"]) expect.soft(dataOnly(wrap(value)),value).toBe(false)
  })

  it("the board renderers draw only through library components", () => {
    expect(renderers.length).toBeGreaterThan(0)
    for (const file of renderers) expect.soft(foreignDrawing(readFileSync(new URL("board/"+file,field),"utf8")),file).toEqual([])
  })

  const foreign = [
    ["<path d='M0 0'/>","<path>"], ["<svg><circle r='1'/></svg>","<circle>"], ["<svg viewBox='0 0 1 1'/>","<svg>"], ["<g ref={drawn}/>","g escape"], ["<foreignObject/>","<foreignObject>"], ["import './board.css'","./board.css"],
    ["import { createElement as h } from 'react'","h"], ["import { NetduinoHeader } from '@/components/field/NetduinoHeader'","NetduinoHeader"],
    ["<g dangerouslySetInnerHTML={{ __html: svg }}/>","g escape"],
  ]
  it("the drawing check catches shapes, styles and escapes of a renderer's own", () => {
    for (const [snippet,found] of foreign) expect.soft(foreignDrawing(snippet),snippet).toContain(found)
  })

  it("every part a board may use has its own component and Storybook page", () => {
    const names = Object.keys(partPolicies)
    expect(names.filter(name => !existsSync(new URL(name+".stories.tsx",field)))).toEqual([])
    expect(Object.values(fieldGroups).flat()).toEqual(expect.arrayContaining(names))
  })

  it("a part outside the approved library cannot enter a board", () => {
    const board = layouts["arduino-nano"]
    const place = (kind: string,ref = "X9") => () => readBoard({ ...board,parts: [...board.parts,{ ref,kind,x: 12.7,y: 38,width: 2,height: 1 }] })
    expect(place("ChipResistor")).not.toThrow()
    for (const kind of ["IcSymbol","BoardAssembly","TemporaryRibbon","Fiducial","TestPad","constructor"]) expect.soft(place(kind),kind).toThrow("Invalid placement X9")
  })

  it("the temporary ribbon stays on P15 of Open746I-C alone", () => {
    const uses = Object.entries(layouts).flatMap(([id,l]) => l.parts.filter(p => partPolicy(p.kind)?.status === "temporary").map(p => id+" "+p.ref))
    expect(uses).toEqual(["open746i-c base:P15"])
    expect(sourceFor("open746i-c").pins.filter(p => p.connector === "P15")).toHaveLength(40)
  })
})

describe("boards are drawn from their layouts alone", () => {
  const root = new URL("../../src/",import.meta.url)
  const files = readdirSync(root,{ recursive: true,encoding: "utf8" }).map(f => f.replaceAll("\\","/"))
  const importsOf = (file: string) => [...readFileSync(new URL(file,root),"utf8").matchAll(/(?:from|import\()\s*"([^"]+)"/g)].map(m => m[1])

  it("no hand-drawn board art is left", () => {
    expect(files.filter(f => /^schematic\/components\/.*-art\.tsx?$/.test(f))).toEqual([])
  })

  it("only the board model and the header catalogue reach from the layouts to the definitions", () => {
    const reaching = files.filter(f => /^schematic\/boards\/.*\.ts$/.test(f) && importsOf(f).some(path => /(?:^|\/)components\//.test(path)))
    expect(reaching.sort()).toEqual(["schematic/boards/model.ts","schematic/boards/pin-header-catalogue.ts"])
  })

  it("every board definition imports its layout and passes it to boardDef", () => {
    const defs = files.filter(f => /^schematic\/components\/.*\.ts$/.test(f) && /\bboardDef\(/.test(readFileSync(new URL(f,root),"utf8")))
    const modules = defs.filter(f => importsOf(f).some(path => /\/(module|bare)-layouts$/.test(path)))
    const boardFiles = defs.filter(file => !modules.includes(file))
    const paths = Object.keys(layouts).map(key => "../boards/"+key)
    const imported = boardFiles.flatMap(file => {
      const matches = importsOf(file).filter(path => paths.includes(path))
      expect(matches.length,file).toBeGreaterThan(0)
      return matches
    })
    expect(imported.sort()).toEqual(paths.sort())
    for (const layout of Object.values(layouts)) for (const id of layout.models) expect(boardLayoutOf(getDef(id)!),id).toBe(layout)
  })

  it("the seal is used by the gate and the registry alone", () => {
    const using = files.filter(f => /\.tsx?$/.test(f) && /\bsealBoard\b/.test(readFileSync(new URL(f,root),"utf8")))
    expect(using.sort()).toEqual(["schematic/boards/board-def.ts","schematic/boards/seal.ts"])
    expect(readFileSync(new URL("schematic/registry.ts",root),"utf8")).toMatch(/byId\.set\(def\.id, admitDef\(def\)\)/)
  })
})
