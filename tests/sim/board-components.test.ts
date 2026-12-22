import { readFileSync, readdirSync } from "node:fs"
import ts from "typescript"
import { expect, it } from "vitest"
import { layouts } from "@/docs/boards/layouts"
import { partPolicy } from "@/docs/field-library"
import { boardLogos } from "@/components/field/board-logos"
import { unoPrint } from "@/components/field/uno-print"
import { corePrinting, printingFor } from "@/docs/boards/printing"

const directory = new URL("../../src/docs/boards/",import.meta.url)
const source = (file: string) => readFileSync(new URL(file,directory),"utf8")
const stories = "../../components/field/BoardAssembly.stories.tsx"
const files = Object.keys(layouts).map(id => id+".ts")
const helpers = ["focus.ts","layouts.ts","model.ts","ports.ts","printing.ts","profile.ts","reservations.ts"]
const components = {
  "BoardAssembly.tsx": ["Workspace","BoardFace","Button","RotateCcw","RotateCw","Icon","Minus","Plus","Maximize"],
  "BoardFace.tsx": ["PCB","DaughterBoard","HeaderBank","Device","Area","Caps","Socket","Soon","TemporaryRibbon","Pin","PinHeader",
    "PushButton","Jumper","Joystick","UsbConnector","DcConnector","SmdLed","IcPackage","SlideSwitch","SolderBridge",
    "ZeroOhmLink","ZeroOhmSelector","mounted.ResistorArray","mounted.Transistor","mounted.Crystal","mounted.Transformer","Component"],
  "daughter.tsx": ["PCB","PinHeader"],
  [stories]: ["BoardAssembly","Example"],
}
const ui = new Set(["svg","div","span","select","option"])
const sources = new Set([
  "react","./model","./layouts","./BoardFace","./focus","./ports","./profile","./printing","./daughter","./reservations","../field-library",
  ...["board-logos","uno-print","pcb-examples","smd-led-detail","joystick-input","temporary-ribbon","pin-label","pin-header-catalogue"]
    .map(name => "@/components/field/"+name),
  ...["types","board-print","dc-jack","fixed-link","geometry","grid","ic-package","jumper","mounted-part","part-label","pcb",
    "pin-header","push-button","silkscreen","slide-switch","smd-led","soon","usb-connectors"].map(name => "@/schematic/"+name),
  ...[...Object.keys(layouts),"open746i-c-art","netduino-plus-2-art"].map(name => "@/schematic/components/"+name),
])
const canvasImports = new Set(["lucide-react","@/hooks/use-element-size","@/components/ui/button"])
const storyImports = new Set(["@/docs/boards/BoardAssembly","@/docs/boards/model","@/docs/component-guides","storybook/test","storybook/preview-api"])
const groups = new Set(["key","ref","style","opacity","transform","data-ref","data-part","data-daughter","data-mate","data-reserved",
  "data-board-view","data-pin","role","tabIndex","className","pointerEvents","aria-label","aria-pressed","aria-hidden","onClick","onKeyDown"])
const forbiddenProps = new Set(["dangerouslySetInnerHTML","children","as","render","asChild","ref","className","style","fill","stroke","d","path","image"])
const domWrites = new Set(["style","classList","innerText","textContent","insertAdjacentElement","insertAdjacentText",
  "outerHTML","innerHTML","insertAdjacentHTML","append","prepend","before","after","replaceWith","appendChild","replaceChildren",
  "insertBefore","setAttributeNS","setProperty","attachShadow","getContext","adoptedStyleSheets","insertRule"])
const spreads: Record<string,string> = {
  BoardAssembly:"args", Workspace:"settings", UsbConnector:"props", DcConnector:"props",
  SlideSwitch:"slidePackages[p.bind]", Soon:"reservationArt(model,area.ref)", Component:"props",
  "mounted.ResistorArray":"props", "mounted.Transistor":"props", "mounted.Crystal":"props", "mounted.Transformer":"props",
}
const parse = (file: string, text: string) => ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true)

function literal(node: ts.Node): boolean {
  if (ts.isObjectLiteralExpression(node)) return node.properties.every(p =>
    ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name) && literal(p.initializer))
  if (ts.isArrayLiteralExpression(node)) return node.elements.every(literal)
  if (ts.isPrefixUnaryExpression(node)) return node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)
  return ts.isStringLiteral(node) || ts.isNumericLiteral(node) || node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword
}

function dataOnly(text: string) {
  const nodes = parse("board.ts",text).statements
  const [from,decl] = nodes
  if (nodes.length !== 2 || !ts.isImportDeclaration(from) || from.moduleSpecifier.getText() !== '"./model"' ||
    !ts.isExportAssignment(decl) || !ts.isCallExpression(decl.expression)) return false
  const call = decl.expression
  const bindings = from.importClause?.namedBindings
  return bindings && ts.isNamedImports(bindings) && bindings.elements.some(e => e.name.text === "readBoard" && !e.propertyName) &&
    call.expression.getText() === "readBoard" && call.arguments.length === 1 &&
    ts.isSatisfiesExpression(call.arguments[0]) && literal(call.arguments[0].expression)
}

function violations(file: string,text: string) {
  const tree = parse(file,text)
  const issues: string[] = []
  const allowed = new Set<string>(components[file as keyof typeof components] ?? [])
  const bindings = new Set<string>()
  const reject = (node: ts.Node) => issues.push(file+":"+(tree.getLineAndCharacterOfPosition(node.getStart()).line+1)+" "+node.getText().slice(0,88))
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const path = node.moduleSpecifier.text
      const imports = node.importClause?.namedBindings
      const data = file === "layouts.ts" && files.includes(path.slice(2)+".ts") && path.startsWith("./")
      const preview = file === stories && path === "../../../.storybook/preview"
      if (!node.importClause || node.importClause.name || !imports) {
        if (!(data || preview) || !node.importClause?.name || imports) reject(node)
      } else if (ts.isNamespaceImport(imports)) {
        if (path !== "@/components/field/MountedParts" || imports.name.text !== "mounted") reject(node)
      } else for (const item of imports.elements) {
        if (item.isTypeOnly || node.importClause.isTypeOnly) continue
        const id = item.name.text
        if (item.propertyName && !["MM_PER_CELL as pitch","defs as blackPills"].includes(item.getText())) reject(item)
        if (partPolicy(id)) {
          if (path !== "@/components/field/"+id) reject(item)
          bindings.add(id)
        } else if (!sources.has(path) && !(file === "BoardAssembly.tsx" && canvasImports.has(path)) && !(file === stories && storyImports.has(path))) reject(item)
        if (path.startsWith("@/components/field/") && /^[A-Z]/.test(id) && !partPolicy(id)) reject(item)
      }
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText()
      const parent = ts.isJsxOpeningElement(node) ? node.parent.parent : node.parent
      const inCanvas = ts.findAncestor(parent,ancestor => ts.isJsxElement(ancestor) && ancestor.openingElement.tagName.getText() === "svg")
      if (inCanvas && tag !== "g" && tag !== "BoardFace") reject(node)
      if (tag === "svg" && !node.attributes.properties.some(attr => ts.isJsxAttribute(attr) && attr.name.getText() === "data-zoom")) reject(node)
      if (tag === "g" && file !== stories && allowed.size) {
        for (const attr of node.attributes.properties) {
          if (!ts.isJsxAttribute(attr) || !groups.has(attr.name.getText())) reject(attr)
          else if (attr.name.getText() === "style" && attr.initializer?.getText().replace(/\s/g,"") !== '{{"--header-surface":surface}asReact.CSSProperties}') reject(attr)
          else if (attr.name.getText() === "className" && attr.initializer?.getText() !== '"group/pin cursor-pointer outline-none"') reject(attr)
        }
      } else if (!allowed.has(tag) && !(file === "BoardAssembly.tsx" && ui.has(tag))) reject(node)
      if (partPolicy(tag) && !bindings.has(tag)) reject(node)
      if (partPolicy(tag) && !ts.isJsxSelfClosingElement(node)) reject(node)
      for (const attr of node.attributes.properties) {
        if (ts.isJsxSpreadAttribute(attr)) {
          if (spreads[tag] !== attr.expression.getText().replace(/\s/g,"")) reject(attr)
        } else if (tag !== "g" && !ui.has(tag) && tag !== "Button" && forbiddenProps.has(attr.name.getText())) reject(attr)
      }
      if (tag === "Component" && !/const\s+Component\s*=\s*mounted\[p\.kind\]/.test(text)) reject(node)
    }
    if (ts.isJsxText(node) && node.text.trim() && file !== "BoardAssembly.tsx") reject(node)
    if (ts.isIdentifier(node) && /^(?:createElement(?:NS)?|createPortal|cloneElement|jsx|jsxs|jsxDEV|eval|require|Function|document|globalThis|dangerouslySetInnerHTML)$/.test(node.text)) reject(node)
    if (ts.isPropertyAccessExpression(node) && domWrites.has(node.name.text)) reject(node)
    if (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression) &&
      (domWrites.has(node.argumentExpression.text) || node.argumentExpression.text === "setAttribute")) reject(node)
    if (ts.isIdentifier(node) && node.text === "window" && (file !== "BoardAssembly.tsx" ||
      !["window.addEventListener","window.removeEventListener"].includes(node.parent.getText()))) reject(node)
    if (ts.isIdentifier(node) && node.text === "setAttribute" && (file !== "BoardAssembly.tsx" ||
      !node.parent.parent.getText().startsWith('group.current?.setAttribute("transform",transform('))) reject(node)
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) reject(node)
    if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
      ["path","svg","image","markup","dangerouslySetInnerHTML","d","fill","stroke","style","className"].includes(node.name.text)) reject(node)
    if (ts.isExportDeclaration(node) && node.moduleSpecifier) reject(node)
    if (ts.isStringLiteralLike(node) && /<\/?(?:svg|path|text|rect|circle|image|foreignObject)\b|data:image\//i.test(node.text)) reject(node)
    node.forEachChild(visit)
  }
  visit(tree)
  return issues
}

it("rejects extra board renderers, sidecar styles and undeclared layouts", () => {
  expect(readdirSync(directory).sort()).toEqual([...files,...helpers,"BoardFace.tsx","BoardAssembly.tsx","daughter.tsx"].sort())
})

it("only catalogued PCB artwork may contribute paths to the print layer", () => {
  expect(Object.keys(boardLogos).sort()).toEqual(["crossedBin","esd","esdOutline","leadFree","nucleo","st","wave"])
  const allowed = new Set<string>([...Object.values(boardLogos).map(m => m.path),unoPrint.Arduino.path!,unoPrint["Uno R3"].path!])
  for (const mark of [...Object.values(layouts).flatMap(printingFor),...corePrinting()]) {
    expect(["legend","logo","contact"]).toContain(mark.role)
    expect(mark).not.toHaveProperty("image")
    if (mark.role === "logo") {
      expect(allowed.has(mark.path!)).toBe(true)
      if (mark.simplified) expect(mark.simplified).toEqual("simplified" in unoPrint.Arduino && unoPrint.Arduino.simplified)
    } else if (mark.path || mark.role === "contact") {
      expect(printingFor(layouts["arduino-uno"])).toContain(mark)
      const { x,y,...art } = mark
      expect(["Digital","Power and analog","Single ground","Shared ground"].map(key => ({ ...unoPrint[key],x,y })))
        .toContainEqual({ ...art,x,y })
    }
  }
})

it.each(files)("%s contains only literal placement data passed directly to readBoard", file => {
  expect(dataOnly(source(file))).toBe(true)
})

it.each([...helpers,...Object.keys(components)])("%s delegates all drawing to library components", file => {
  expect(violations(file,source(file))).toEqual([])
})

it.each(["<path/>","<circle/>","<rect/>","<text/>","<foreignObject/>","<image/>","<svg/>","<g fill='red'/>","<g {...props}/>",
  "<g style={{background:'red'}}/>","<g>custom</g>","<NetduinoHeader/>","<HeaderLegend/>","<PinHeader/>",
  "React.createElement('path')","document.createElementNS(ns,'path')","import('./custom')","node.innerHTML = svg",
  "node.style.fill = 'red'","node['innerHTML'] = svg","node.classList.add('custom')","node.insertAdjacentElement('afterend',svg)",
  "node.getContext('2d')","node.textContent = label","const props = { 'style': { color: 'red' } }",
  "import { Custom as PinHeader } from './local'","import { PinHeader } from './local'","import './board.css'",
  "import { custom } from './draw'","<Component/>","node.setAttribute('fill',paint)","export * from './draw'",
  "import { PinHeader } from '@/components/field/PinHeader'; const item = <PinHeader {...override}/>",
  "import { Pin } from '@/components/field/Pin'; const item = <Pin style={{color:'red'}}/>",
  "import { Pin } from '@/components/field/Pin'; const item = <Pin>{custom}</Pin>","const mark = { path: 'M0 1' }"])(
  "rejects an assembly escape through %s", snippet => {
    expect(violations("BoardFace.tsx",snippet)).not.toEqual([])
  })

it.each(["<svg/>","<svg data-zoom={100}><span>overlay</span></svg>","<svg data-zoom={10}><g><Icon/></g></svg>","<svg data-zoom={10}><Button/></svg>"])(
  "keeps controls outside the board drawing: %s", snippet => {
    expect(violations("BoardAssembly.tsx",snippet)).not.toEqual([])
  })

it.each(["draw()","{...part}","{get x(){return 1}}","{paint: () => null}","{[key]: 1}","[...extra]"])(
  "rejects executable placement data %s", value => {
    expect(dataOnly('import { readBoard } from "./model"; export default readBoard('+value+' satisfies BoardLayout)')).toBe(false)
  })

it("every populated Storybook example uses the assembly instead of a field symbol or a copied board", () => {
  const field = new URL("../../src/components/field/",import.meta.url)
  const examples = ["PCBPreview.tsx","OpenHeaderBoard.tsx","PinPreview.tsx","PushButton.stories.tsx","SmdLed.stories.tsx","BoardLine.stories.tsx"]
  const faults: string[] = []
  for (const file of readdirSync(field).filter(f => /(?:stories|Preview|Sample|Board)\.tsx$/.test(f))) {
    const text = readFileSync(new URL(file,field),"utf8")
    if (examples.includes(file) && !text.includes("<BoardPreview ")) faults.push(file+" missing BoardPreview")
    const tree = parse(file,text)
    function visit(node: ts.Node) {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) &&
          /\/(?:ComponentView|PinLayer)$/.test(node.moduleSpecifier.text)) faults.push(file+" field layer")
      if (ts.isJsxSelfClosingElement(node) && node.tagName.getText() === "IcSymbol" &&
          !["PinPreview.tsx","IcSymbol.stories.tsx"].includes(file)) faults.push(file+" field symbol")
      if (ts.isIdentifier(node) && ["openBoardArt","boardArt"].includes(node.text)) faults.push(file+" alternate drawing")
      node.forEachChild(visit)
    }
    visit(tree)
  }
  expect(faults).toEqual([])
})
