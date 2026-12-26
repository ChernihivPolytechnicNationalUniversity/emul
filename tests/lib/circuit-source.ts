import { posix } from "node:path"
import ts from "typescript"

export const sourceRules = ["raw-builder", "literal-document", "literal-part", "literal-example", "forged-design"] as const
export type SourceRule = (typeof sourceRules)[number]
export type SourceFault = { rule: SourceRule; file: string; line: number }

const BUILDER = "src/schematic/builder"

function resolved(file: string, specifier: string): string {
  const path = specifier.startsWith("@/") ? `src/${specifier.slice(2)}` : specifier.startsWith(".") ? posix.join(posix.dirname(file), specifier) : specifier
  return path.replace(/\.tsx?$/, "")
}

function namesTheBuilder(clause: ts.ImportClause | ts.NamedExportBindings | undefined): boolean {
  if (!clause) return true
  if (ts.isNamespaceExport(clause)) return true
  if (ts.isNamedExports(clause)) return clause.elements.some((e) => (e.propertyName ?? e.name).text === "builder")
  const bindings = clause.namedBindings
  if (!bindings) return false
  return ts.isNamespaceImport(bindings) || bindings.elements.some((e) => (e.propertyName ?? e.name).text === "builder")
}

function importsTheBuilder(node: ts.Node, file: string): boolean {
  const reaches = (specifier: ts.Node | undefined) => !!specifier && ts.isStringLiteralLike(specifier) && resolved(file, specifier.text) === BUILDER
  if (ts.isImportDeclaration(node)) return reaches(node.moduleSpecifier) && !!node.importClause && namesTheBuilder(node.importClause)
  if (ts.isExportDeclaration(node)) return reaches(node.moduleSpecifier) && namesTheBuilder(node.exportClause)
  return ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && reaches(node.arguments[0])
}

function fieldsOf(literal: ts.ObjectLiteralExpression): Map<string, ts.Expression | undefined> {
  return new Map(literal.properties.flatMap((p) => {
    if (!p.name || !(ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name))) return []
    return [[p.name.text, ts.isPropertyAssignment(p) ? p.initializer : undefined] as const]
  }))
}

const isText = (value: ts.Expression | undefined) => !!value && ts.isStringLiteralLike(value)

function literalFaults(literal: ts.ObjectLiteralExpression): SourceRule[] {
  const fields = fieldsOf(literal)
  const has = (...names: string[]) => names.every((name) => fields.has(name))
  return [
    ...(has("objects", "wires", "parts") ? ["literal-document" as const] : []),
    ...(isText(fields.get("def")) && (has("x") || has("y") || literal.properties.some(ts.isSpreadAssignment)) ? ["literal-part" as const] : []),
    ...(has("description", "build") ? ["literal-example" as const] : []),
  ]
}

const claimsChecked = (node: ts.Node) => (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) && /\bCheckedDesign\b/.test(node.type.getText())

export function sourceFaults(file: string, text: string): SourceFault[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const faults: SourceFault[] = []
  const visit = (node: ts.Node) => {
    const rules: SourceRule[] = [
      ...(importsTheBuilder(node, file) ? ["raw-builder" as const] : []),
      ...(ts.isObjectLiteralExpression(node) ? literalFaults(node) : []),
      ...(claimsChecked(node) ? ["forged-design" as const] : []),
    ]
    faults.push(...rules.map((rule) => ({ rule, file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1 })))
    ts.forEachChild(node, visit)
  }
  visit(source)
  return faults
}

export function loadedAtOnce(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false)
  return source.statements.flatMap((node) => {
    if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) || !node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) return []
    if (ts.isExportDeclaration(node) ? node.isTypeOnly : node.importClause?.isTypeOnly) return []
    return [resolved(file, node.moduleSpecifier.text)]
  })
}
