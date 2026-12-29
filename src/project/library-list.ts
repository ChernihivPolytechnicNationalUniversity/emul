import { librariesOf, type LibraryPick } from "emul-shared/libraries"
import type { SourceFile } from "emul-shared/source"
import { ownLibraries } from "./own-library"

export function readLibraries(files: readonly SourceFile[]): { list: LibraryPick[]; error: string | null } {
  try {
    return { list: librariesOf(files), error: null }
  } catch (e) {
    return { list: [], error: (e as Error).message }
  }
}

export const libraryCount = (files: readonly SourceFile[]) => readLibraries(files).list.length + ownLibraries(files).length
