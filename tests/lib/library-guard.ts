import { posix } from "node:path"
import ts from "typescript"

export type Sources = ReadonlyMap<string, string>
export type Role = "piece" | "editor" | "page" | "picture"
export type Library = {
  parts: Readonly<Record<string, { requires?: readonly string[] }>>
  others: Readonly<Record<string, Role>>
}

const FIELD = "src/components/field/"
const BOARD = FIELD + "board/"
const drawn = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "image", "use", "foreignObject", "canvas", "img"])
const byHand = new Set(["createElement", "cloneElement", "createElementNS", "jsx", "jsxs"])

const parsed = new Map<string, Map<string, ts.SourceFile>>()
export function parse(file: string, text: string) {
  const versions = parsed.get(file) ?? new Map<string, ts.SourceFile>()
  parsed.set(file, versions)
  const known = versions.get(text)
  if (known) return known
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  versions.set(text, source)
  return source
}

export function each(node: ts.Node, visit: (node: ts.Node) => void) {
  visit(node)
  node.forEachChild(child => each(child, visit))
}

const exported = (node: ts.Node) => ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)
const isFunction = (node: ts.Expression | undefined): boolean => !!node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isCallExpression(node) && node.arguments.some(isFunction))

function perSource<T>(analyse: (source: ts.SourceFile) => T) {
  const results = new WeakMap<ts.SourceFile, T>()
  return (file: string, text: string) => {
    const source = parse(file, text)
    const cached = results.get(source)
    if (cached !== undefined) return cached
    const result = analyse(source)
    results.set(source, result)
    return result
  }
}

export const componentsOf = perSource(source => {
  return source.statements.flatMap(s => {
    if (ts.isExportAssignment(s)) return ["default"]
    if (!exported(s)) return []
    if (ts.isFunctionDeclaration(s)) return [s.name?.text ?? "default"]
    if (ts.isVariableStatement(s)) return s.declarationList.declarations.filter(d => /[a-z]/.test(d.name.getText()) || isFunction(d.initializer)).map(d => d.name.getText())
    return []
  }).filter(name => name === "default" || /^[A-Z]/.test(name))
})

type Import = { from: string; names: string[]; whole: boolean; passedOn?: true }

export function resolved(file: string, specifier: string, sources: Sources): string {
  const path = specifier.startsWith("@/") ? "src/" + specifier.slice(2) : specifier.startsWith(".") ? posix.join(posix.dirname(file), specifier) : ""
  return [path, path + ".ts", path + ".tsx", path + "/index.ts", path + "/index.tsx"].find(f => sources.has(f)) ?? specifier
}

const COMPUTED = "a computed path"
const statedImports = perSource(source => {
  const found: Import[] = []
  each(source, node => {
    if (ts.isImportDeclaration(node)) {
      const { importClause: clause } = node
      if (clause?.isTypeOnly) return
      const bindings = clause?.namedBindings
      const named = bindings && ts.isNamedImports(bindings) ? bindings.elements.filter(e => !e.isTypeOnly).map(e => (e.propertyName ?? e.name).text) : []
      const names = [...clause?.name ? ["default"] : [], ...named]
      const whole = !!bindings && ts.isNamespaceImport(bindings)
      if (!clause || names.length || whole) found.push({ from: (node.moduleSpecifier as ts.StringLiteral).text, names, whole })
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly) {
      const names = node.exportClause && ts.isNamedExports(node.exportClause) ? node.exportClause.elements.filter(e => !e.isTypeOnly).map(e => (e.propertyName ?? e.name).text) : []
      if (names.length || !node.exportClause || ts.isNamespaceExport(node.exportClause))
        found.push({ from: (node.moduleSpecifier as ts.StringLiteral).text, names, whole: !names.length, passedOn: true })
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [target] = node.arguments
      found.push({ from: target && ts.isStringLiteralLike(target) ? target.text : COMPUTED, names: [], whole: true })
    }
  })
  return found
})

export const importsOf = (file: string, text: string, sources: Sources): Import[] =>
  statedImports(file, text).map(item => item.from === COMPUTED ? item : { ...item, from: resolved(file, item.from, sources) })

type Found = { node: ts.Node; file: string }
const peeled = (node: ts.Expression): ts.Expression => ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node) ? peeled(node.expression) : node
const rootOf = (node: ts.Expression): ts.Expression => ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) ? rootOf(peeled(node.expression)) : node

const bindingsOf = perSource(source => {
  const found = new Map<string, ts.Node[]>()
  const add = (name: ts.Node | undefined, node: ts.Node) => { if (name && ts.isIdentifier(name)) found.set(name.text, [...found.get(name.text) ?? [], node]) }
  each(source, node => {
    if (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isImportSpecifier(node) || ts.isImportClause(node) || ts.isNamespaceImport(node)) add(node.name, node)
  })
  return found
})

const isImported = (node: ts.Node) => ts.isImportSpecifier(node) || ts.isImportClause(node) || ts.isNamespaceImport(node)

export const tagsOf = perSource(source => {
  const bindings = bindingsOf(source.fileName, source.text)
  const plain = new Set<string>(), unread = new Set<string>(), icons = new Set<string>()

  function follow(value: ts.Expression, tag: string, seen: ReadonlySet<ts.Node>): void {
    const node = peeled(value)
    if (seen.has(node)) return void unread.add(tag)
    const next = new Set([...seen, node])
    if (ts.isStringLiteralLike(node)) return void plain.add(node.text)
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isClassExpression(node)) return
    if (ts.isConditionalExpression(node)) return [node.whenTrue, node.whenFalse].forEach(branch => follow(branch, tag, next))
    if (ts.isBinaryExpression(node) && /^(?:\|\||\?\?|&&)$/.test(node.operatorToken.getText())) return [node.left, node.right].forEach(branch => follow(branch, tag, next))
    if (ts.isCallExpression(node) && /^(?:React\.)?(?:memo|forwardRef)$/.test(node.expression.getText()) && node.arguments[0]) return follow(node.arguments[0], tag, next)
    if (ts.isIdentifier(node)) {
      const declared = bindings.get(node.text) ?? []
      if (!declared.length) return void unread.add(tag)
      for (const at of declared) {
        if (isImported(at) || ts.isFunctionDeclaration(at) || ts.isClassDeclaration(at)) continue
        if (ts.isVariableDeclaration(at) && at.initializer && (at.parent.flags & ts.NodeFlags.Const)) follow(at.initializer, tag, next)
        else unread.add(tag)
      }
      return
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      if (ts.isPropertyAccessExpression(node) && node.name.text === "icon") return void icons.add(tag)
      const root = rootOf(node)
      const declared = ts.isIdentifier(root) ? bindings.get(root.text) ?? [] : []
      const context = (at: ts.Node) => ts.isPropertyAccessExpression(node) && node.name.text === "Provider" && ts.isVariableDeclaration(at) && !!at.initializer && /^(?:React\.)?createContext\b/.test(at.initializer.getText())
      if (declared.length && declared.every(at => ts.isNamespaceImport(at) || root.getText() === "React" && isImported(at) || context(at))) return
    }
    unread.add(tag)
  }

  each(source, node => {
    if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return
    const tag = node.tagName.getText()
    if (/^[a-z][\w:-]*$/.test(tag)) plain.add(tag)
    else follow(node.tagName as ts.Expression, tag, new Set())
  })
  return { plain: [...plain], unread: [...unread], icons: [...icons] }
})

const drawsItself = (file: string, text: string) => tagsOf(file, text).plain.filter(tag => drawn.has(tag))

const markupSinks = new Set(["dangerouslySetInnerHTML", "innerHTML", "outerHTML", "insertAdjacentHTML", "setHTMLUnsafe", "createContextualFragment"])

const handMade = perSource(source => {
  const found: string[] = []
  const bindings = bindingsOf(source.fileName, source.text)
  const fromReact = (node: ts.Expression) => ts.isIdentifier(node) && (node.text === "React" || !!bindings.get(node.text)?.some(at => (ts.isImportClause(at) ? at.parent : ts.isNamespaceImport(at) ? at.parent.parent : undefined)?.moduleSpecifier.getText().slice(1, -1).startsWith("react")))
  each(source, node => {
    if (ts.isImportSpecifier(node) && byHand.has((node.propertyName ?? node.name).text)) found.push(node.getText())
    if (ts.isPropertyAccessExpression(node) && fromReact(node.expression) && byHand.has(node.name.text)) found.push(node.getText())
    if (ts.isElementAccessExpression(node) && fromReact(node.expression)) found.push(node.getText())
    if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer && fromReact(node.initializer)) found.push(node.getText())
    if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && markupSinks.has(node.text)) found.push(node.text)
  })
  return found
})

const builtInTheDocument = perSource(source => {
  const found: string[] = []
  each(source, node => {
    if (ts.isPropertyAccessExpression(node) && ["createElement", "createElementNS", "appendChild", "append", "prepend", "replaceChildren", "insertBefore"].includes(node.name.text)) found.push(node.name.text)
  })
  return found
})

export const partFiles = (sources: Sources, { parts, others }: Library) => new Map([...sources].flatMap(([file, text]) =>
  !file.startsWith(FIELD) || file.startsWith(BOARD) || !/^(?!.*stories).*\.tsx$/.test(file) || Object.hasOwn(others, file.slice(FIELD.length, -4)) ? []
    : componentsOf(file, text).filter(name => Object.hasOwn(parts, name)).map(name => [name, file] as const)))

export function drawingFaults(sources: Sources, { parts, others }: Library): string[] {
  const isPart = (name: string) => Object.hasOwn(parts, name)
  const faults: string[] = []
  const fields = [...sources].filter(([file]) => file.startsWith(FIELD) && !/stories/.test(file))
  const owned = new Map(fields.filter(([file]) => file.endsWith(".tsx") && !file.startsWith(BOARD))
    .map(([file, text]) => [file, componentsOf(file, text)] as const).filter(([file, names]) => names.some(isPart) && !roleOf(file)))
  function roleOf(file: string): Role | undefined {
    const key = file.slice(FIELD.length).replace(/\.tsx$/, "")
    return file.startsWith(FIELD) && Object.hasOwn(others, key) ? others[key] : undefined
  }

  for (const [file, text] of fields) {
    const part = owned.get(file)
    const board = file.startsWith(BOARD)
    for (const made of handMade(file, text)) faults.push(`${file} builds markup by hand (${made}): write JSX, so that the check can read it`)
    if (file.endsWith(".ts")) {
      for (const { from, passedOn } of importsOf(file, text, sources)) if (passedOn && from.endsWith(".tsx")) faults.push(`${file} passes on ${from}: import a component from its own file`)
      continue
    }
    const tags = drawsItself(file, text)
    if (!board && !part && !roleOf(file)) for (const tag of tagsOf(file, text).unread) if (tags.length || /^[A-Z]\w*$/.test(tag)) faults.push(`${file} draws <${tag}>, which the check cannot follow: name the component it draws`)
    if (!board && !part && tags.length && !roleOf(file)) faults.push(`${file} draws <${tags[0]}> but is no library part: add the part to part-library.ts with its story and tests, or use an existing part`)
    if (part) for (const name of part) if (!isPart(name)) faults.push(`${file} also exports ${name}, which is no library part: add it to part-library.ts or keep it private`)
    if (!board && !part && roleOf(file) !== "piece") continue
    if (roleOf(file) !== "picture") for (const made of builtInTheDocument(file, text)) faults.push(`${file} adds elements to the page by hand (${made}): write JSX, so that the check can read it`)
    const { plain, unread, icons } = tagsOf(file, text)
    for (const tag of [...unread, ...icons]) faults.push(`${file} draws <${tag}>, which the check cannot follow: name the component it draws`)
    if (board) for (const tag of plain) if (tag !== "g" && !(tag === "svg" && roleOf(file) === "picture")) faults.push(`${file} draws <${tag}> by itself: a board draws only with library parts`)

    const needs = new Set<string>()
    for (const { from, names, whole, passedOn } of importsOf(file, text, sources)) {
      if (/\.(?:svg|png|webp|jpe?g|gif)$/.test(from) || board && from.endsWith(".css")) faults.push(`${file} brings its own artwork ${from}: draw it in a library part`)
      if (from === "a computed path") faults.push(`${file} loads ${from}: import library parts by name`)
      if (!from.startsWith("src/") && !/\.\w+$/.test(from) && !/^(?:react|react-dom|cn)(?:\/|$)/.test(from)) faults.push(`${file} imports ${from}: a board and its parts are drawn with this library only`)
      if (!from.endsWith(".tsx") || board && from.startsWith(BOARD)) continue
      if (roleOf(file) === "picture" && from === FIELD + "BoardView.tsx" && !whole && !passedOn && names.length === 1 && names[0] === "BoardView") continue
      const available = owned.get(from)
      if (!available && !(roleOf(from) === "piece" && !board)) {
        faults.push(`${file} draws with ${names.join(", ") || "everything"} from ${from}, which is no library part: add the part to the library or use an existing one`)
        continue
      }
      for (const name of whole ? available ?? [] : names) if (isPart(name)) needs.add(name)
    }
    if (part) for (const name of part) {
      const said = parts[name]?.requires ?? []
      for (const need of needs) if (!said.includes(need) && !part.includes(need)) faults.push(`${name} draws ${need} inside itself: name it in \`requires\` of its policy in part-library.ts`)
      for (const need of said) if (!needs.has(need)) faults.push(`${name} requires ${need} but does not draw it: remove it from its policy`)
    }
  }
  for (const [key, role] of Object.entries(others)) {
    const file = FIELD + key + ".tsx"
    if (role === "picture" && sources.has(file) && builtInTheDocument(file, sources.get(file)!).length) continue
    if (!sources.has(file) || !drawsItself(file, sources.get(file)!).length && !componentsOf(file, sources.get(file)!).some(isPart)) faults.push(`${file} no longer needs its place on the list of drawing files (${role}): remove it`)
  }
  return faults
}

const wild = [
  /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b(?![\w-])/i,
  /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.]/i,
  /\b(?:fill|stroke|text|bg|border|ring|decoration|from|via|to|shadow)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone|black|white)\b(?:-\d+)?/,
  /\b(?:fill|stroke|text|bg|font)-\[[^\]]*\]/,
  /\bfont-(?:serif)\b/,
]
const colourNames = new Set(["fill", "stroke", "color", "stopColor", "floodColor", "background", "backgroundColor"])
const plainColour = /^(?:none|transparent|currentColor|inherit|context-(?:fill|stroke)|var\(--[\w-]+(?:,.*)?\)|color-mix\(.*\)|url\(#.*\)|)$/s

const tagOf = (node: ts.Node) => ts.isJsxElement(node) ? node.openingElement.tagName.getText() : ""
const within = (node: ts.Node | undefined, tag: string): boolean => !!node && (tagOf(node) === tag || within(node.parent, tag))
const styles = (node: ts.Node) => ts.isJsxAttribute(node) ? /^[a-z]/.test((node.parent.parent as ts.JsxOpeningLikeElement).tagName.getText())
  : ts.isObjectLiteralExpression(node.parent) && /\bstyle=\{\{/.test(node.parent.parent.parent.getText().slice(0, 9))

export function paintFaults(file: string, text: string, tokens: ReadonlySet<string>): string[] {
  const faults: string[] = []
  const strings: string[] = []
  if (file.endsWith(".css")) {
    const plain = text.replace(/\/\*[\s\S]*?\*\//g, "")
    strings.push(plain)
    for (const [, name, value] of plain.matchAll(/(?:^|[;{\s])(fill|stroke|color|background(?:-color)?|font-family)\s*:\s*([^;}]+)/g)) {
      const fine = name === "font-family" ? /^var\(--font-(?:sans|mono)\)$/ : plainColour
      if (!fine.test(value.trim())) faults.push(`${file} sets ${name} to ${value.trim()}`)
    }
  } else each(parse(file, text), node => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) strings.push(node.text)
    if (!ts.isJsxAttribute(node) && !ts.isPropertyAssignment(node)) return
    const name = node.name.getText()
    const value = node.initializer
    if (within(node, "mask") || name === "color" && !styles(node)) return
    if (!value || !colourNames.has(name) && name !== "fontFamily") return
    each(value, inner => {
      if (!ts.isStringLiteralLike(inner) || ts.isBinaryExpression(inner.parent) && /^[=!]==?$/.test(inner.parent.operatorToken.getText()) || ts.isElementAccessExpression(inner.parent)) return
      if (!(name === "fontFamily" ? /^var\(--font-(?:sans|mono)\)$/ : plainColour).test(inner.text)) faults.push(`${file} sets ${name} to ${inner.text}`)
    })
  })
  for (const value of strings) {
    for (const rule of wild) {
      const hit = rule.exec(value)
      if (hit) faults.push(`${file} paints with ${hit[0]}`)
    }
    for (const [, token] of value.matchAll(/var\((--[\w-]+)/g)) if (!tokens.has(token) && !/^--color-(?:white|black|neutral-\d+)$/.test(token)) faults.push(`${file} uses ${token}, which no stylesheet defines`)
  }
  return [...new Set(faults)].map(fault => fault + ": use a token from src/index.css")
}

function valueOf(value: ts.Expression, file: string, sources: Sources, depth = 0): Found | undefined {
  const node = peeled(value)
  if (depth > 12) return
  const text = sources.get(file)!
  if (ts.isIdentifier(node)) {
    const declared = bindingsOf(file, text).get(node.text) ?? []
    const at = declared.find(ts.isImportSpecifier)
    if (at) {
      const from = resolved(file, (at.parent.parent.parent.moduleSpecifier as ts.StringLiteral).text, sources)
      const there = sources.has(from) && bindingsOf(from, sources.get(from)!).get((at.propertyName ?? at.name).text)?.find(d => ts.isVariableDeclaration(d) || ts.isFunctionDeclaration(d))
      if (!there) return
      return ts.isVariableDeclaration(there) && there.initializer ? valueOf(there.initializer, from, sources, depth + 1) : { node: there, file: from }
    }
    const [own] = declared
    if (own && ts.isVariableDeclaration(own) && own.initializer) return valueOf(own.initializer, file, sources, depth + 1)
    return own && ts.isFunctionDeclaration(own) ? { node: own, file } : undefined
  }
  if (ts.isPropertyAccessExpression(node)) {
    const whole = valueOf(node.expression, file, sources, depth + 1)
    if (!whole) return
    if (!ts.isObjectLiteralExpression(whole.node)) return whole
    const property = whole.node.properties.find(p => p.name?.getText() === node.name.text)
    if (property && ts.isPropertyAssignment(property)) return valueOf(property.initializer, whole.file, sources, depth + 1)
    return property && ts.isShorthandPropertyAssignment(property) ? valueOf(property.name, whole.file, sources, depth + 1) : undefined
  }
  if (ts.isCallExpression(node)) {
    const made = valueOf(node.expression, file, sources, depth + 1)
    if (!made || !ts.isFunctionDeclaration(made.node) && !ts.isArrowFunction(made.node)) return { node, file }
    const { body } = made.node
    const back = body && ts.isBlock(body) ? body.statements.find(ts.isReturnStatement)?.expression : body as ts.Expression | undefined
    return back && valueOf(back, made.file, sources, depth + 1) || { node, file }
  }
  return { node, file }
}

export function storyFaults(name: string, group: string, sources: Sources, partsWithFile: ReadonlyMap<string, string>): string[] {
  const file = FIELD + name + ".stories.tsx"
  const text = sources.get(file)
  const fail = (what: string) => `${name} ${what}: a part needs its page in ${file} before a board can use it`
  if (text === undefined) return [fail("has no Storybook page")]
  const faults: string[] = []
  const source = parse(file, text)
  const stories = source.statements.flatMap(s => ts.isVariableStatement(s) && exported(s) ? s.declarationList.declarations.map(d => d.name.getText()) : [])
  const titles: string[] = []
  const settings = new Set<string>()
  const filled = (value: Found | undefined): boolean => {
    if (!value) return false
    if (!ts.isObjectLiteralExpression(value.node)) return true
    return value.node.properties.some(p => !ts.isSpreadAssignment(p) || filled(valueOf(p.expression, value.file, sources)))
  }
  const collect = (value: Found | undefined) => {
    if (!value || !ts.isObjectLiteralExpression(value.node)) return
    for (const p of value.node.properties) {
      if (ts.isSpreadAssignment(p)) collect(valueOf(p.expression, value.file, sources))
      else if (!p.name) continue
      else if (filled(ts.isPropertyAssignment(p) ? valueOf(p.initializer, value.file, sources) : ts.isShorthandPropertyAssignment(p) ? valueOf(p.name, value.file, sources) : undefined)) settings.add(p.name.getText())
      else settings.delete(p.name.getText())
    }
  }
  each(source, node => {
    if (!ts.isCallExpression(node) || !/\.meta$/.test(node.expression.getText()) || !node.arguments[0] || !ts.isObjectLiteralExpression(node.arguments[0])) return
    collect({ node: node.arguments[0], file })
    for (const p of node.arguments[0].properties) {
      if (ts.isPropertyAssignment(p) && p.name.getText() === "title" && ts.isStringLiteralLike(p.initializer)) titles.push(p.initializer.text)
    }
  })
  if (titles.length !== 1 || titles[0] !== `Field/${group}/${name}`) faults.push(fail(`is titled ${titles.join(", ") || "nothing"} instead of Field/${group}/${name}`))
  if (stories[0] !== "Playground") faults.push(fail("does not open with a Playground"))
  if (stories.length < 2) faults.push(fail("has no example beside its Playground"))
  for (const key of ["args", "argTypes"]) if (!settings.has(key)) faults.push(fail("has no " + (key === "args" ? "starting values" : "controls")))

  const home = partsWithFile.get(name)
  if (home) {
    const seen = new Set<string>()
    const reach = (at: string) => {
      const body = sources.get(at)
      if (seen.has(at) || body === undefined) return
      seen.add(at)
      if (at !== home) importsOf(at, body, sources).forEach(({ from }) => reach(from))
    }
    reach(file)
    if (!seen.has(home)) faults.push(fail("shows a page that never draws the part from " + home))
  }
  return faults
}

export function sizeTables(file: string, text: string): string[] {
  const found: string[] = []
  const unwrap = (node: ts.Expression): ts.Expression => ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node
  const isNumber = (node: ts.Expression) => ts.isNumericLiteral(unwrap(node))
  const sized = (node: ts.Expression) => {
    const value = unwrap(node)
    if (!ts.isObjectLiteralExpression(value)) return false
    const sides = value.properties.flatMap(p => ts.isPropertyAssignment(p) && isNumber(p.initializer) ? [p.name.getText()] : [])
    return [["width", "height"], ["w", "h"], ["width", "length"], ["widthMm", "lengthMm"]].some(pair => pair.every(side => sides.includes(side)))
  }
  each(parse(file, text), node => {
    if (!ts.isVariableDeclaration(node) || !node.initializer) return
    each(node.initializer, inner => {
      if (!ts.isObjectLiteralExpression(inner)) return
      const rows = inner.properties.filter(ts.isPropertyAssignment)
      if (rows.filter(p => sized(p.initializer)).length >= 2) found.push(node.name.getText())
    })
  })
  return [...new Set(found)]
}

export function definedTokens(sources: Sources): Set<string> {
  return new Set([...sources].flatMap(([file, text]) =>
    [...text.matchAll(file.endsWith(".css") ? /(--[\w-]+)\s*:/g : /["'](--[\w-]+)["']\s*[:,\]]/g)].map(([, name]) => name)))
}
