import type { SourceFile } from "emul-shared/source"
import type { Drafts, PlacedObject } from "@/schematic/types"
import { byPath } from "./files"
import type { Starter } from "./starters"

type Code = Pick<PlacedObject, "project" | "drafts">

export function sameProject(a: readonly SourceFile[], b: readonly SourceFile[]): boolean {
  const [x, y] = [a, b].map((files) => [...files].sort(byPath))
  return x!.length === y!.length && x!.every((f, i) => f.path === y![i]!.path && f.content === y![i]!.content)
}

const isOwnWork = (files: readonly SourceFile[], starters: readonly Starter[]) => files.some((f) => f.content.trim()) && !starters.some((s) => sameProject(s.files, files))

function withCurrentKept({ project, drafts = {} }: Code, starters: readonly Starter[], at: number, id: string): Drafts {
  if (!project || !isOwnWork(project, starters) || Object.values(drafts).some((d) => sameProject(d.files, project))) return drafts
  return { ...drafts, [id]: { at, files: project } }
}

export const startedFrom = (code: Code, starters: readonly Starter[], files: SourceFile[], at = Date.now(), id: string = crypto.randomUUID()): Required<Code> => ({
  project: files,
  drafts: withCurrentKept(code, starters, at, id),
})

export function draftOpened(code: Code, starters: readonly Starter[], draft: string, at = Date.now(), id: string = crypto.randomUUID()): Required<Code> | null {
  const opened = code.drafts?.[draft]
  if (!opened) return null
  const { [draft]: _opened, ...rest } = withCurrentKept(code, starters, at, id)
  return { project: opened.files, drafts: rest }
}
