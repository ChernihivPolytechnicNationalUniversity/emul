import { casesOf, standardCase, type DrawnCase } from "@/schematic/part-standard"

export const customCase = "Custom"

export function caseNames(kind: string) {
  const cases = casesOf(kind)
  const long = (name: string) => Math.max(cases[name].width, cases[name].height)
  const short = (name: string) => Math.min(cases[name].width, cases[name].height)
  return Object.keys(cases).sort((a, b) => long(a) - long(b) || short(a) - short(b))
}

function sizeCodeLabels(kind: string) {
  const cases = casesOf(kind)
  return Object.fromEntries(Object.keys(cases).filter(name => /^\d+$/.test(name)).map(name => {
    const { width, height } = cases[name]
    return [name, `${name} (${Math.max(width, height)} × ${Math.min(width, height)} mm)`]
  }))
}

export function caseName(kind: string, part: DrawnCase) {
  const match = standardCase(kind, part)
  return match && match.error < 1e-9 ? match.name : customCase
}

export function caseControl(kind: string) {
  return {
    name: "Package", options: [...caseNames(kind), customCase], control: { type: "select" as const, labels: sizeCodeLabels(kind) },
    description: "Load a standard case or enter your own.",
  }
}

export const whenCustom = { if: { arg: "package", eq: customCase } } as const
