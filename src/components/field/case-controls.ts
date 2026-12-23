import { casesOf, standardCase, type DrawnCase } from "@/schematic/part-standard"

export const customCase = "Custom"

export function caseNames(kind: string) {
  const cases = casesOf(kind)
  const area = (name: string) => cases[name].width * cases[name].height
  return Object.keys(cases).sort((a, b) => area(a) - area(b))
}

export function caseName(kind: string, part: DrawnCase) {
  const match = standardCase(kind, part)
  return match && match.error < 1e-9 ? match.name : customCase
}

export function caseControl(kind: string) {
  return {
    name: "Package", options: [...caseNames(kind), customCase], control: "select" as const,
    description: "Load a standard case or enter your own.",
  }
}

export const whenCustom = { if: { arg: "package", eq: customCase } } as const
