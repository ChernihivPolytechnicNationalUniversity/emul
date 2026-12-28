export type Site = { file: string; line: number; from: number; to: string; end: number; was: string }
export function sitesIn(file: string, text: string, lines: (line: number) => boolean): Site[]
export function spread<T>(perFile: T[][], most: number): T[]
