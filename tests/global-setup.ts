import { readPartsByTest, takeNotes, writePartsByTest } from "./lib/parts-asked"

export default function () {
  takeNotes()
  return () => {
    const notes = Object.entries(takeNotes())
    if (!notes.length) return
    const parts = readPartsByTest()
    for (const [file, asked] of notes) parts[file] = [...new Set([...parts[file] ?? [], ...asked])]
    writePartsByTest(parts)
  }
}
