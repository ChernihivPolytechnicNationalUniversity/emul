/** @module-tag slow */
import { describe, expect, it } from "vitest"
import { openedFile, parseProject, projectFile, schematicText } from "@/project/project-store"
import { VERSION_5_PARTS } from "@/schematic/former-boards"
import { getDef, loadAllDefs } from "@/schematic/registry"
import { releasedCode } from "../lib/released/code"
import { BOARDS } from "../lib/released/editor"
import { generatedDrawings, recordedDrawings, tightDrawings, type Drawing } from "../lib/upgrade-drawings"

const SCREENS = ["lcd-1602", "lcd-1602-i2c", "oled-ssd1306-i2c", "oled-ssd1306-spi", "oled-ssd1306-i2c-32"]

const opened = async (text: string) => {
  const project = await parseProject(text)
  if (!project) throw new Error("not a schematic")
  return project
}

async function changedWhenOpenedAgain(drawings: readonly Drawing[]): Promise<string[]> {
  const changed: string[] = []
  for (const { name, saved } of drawings) {
    const first = await opened(JSON.stringify(saved))
    const text = schematicText(first.doc)
    const second = await opened(text)
    const secondText = schematicText(second.doc)
    const third = await opened(secondText)
    if (secondText !== text) changed.push(`${name}: the second save`)
    if (schematicText(third.doc) !== text) changed.push(`${name}: the third save`)
    const said = [second, third].flatMap(({ notes, rewired, setOut }) => [...notes, ...rewired, ...setOut])
    if (said.length) changed.push(`${name}: says ${said.join(" ")}`)
  }
  return changed
}

describe("a drawing is upgraded once, and does not change when opened and saved again", () => {
  it("every recorded drawing", async () => {
    const drawings = recordedDrawings()
    expect(drawings.length).toBeGreaterThanOrEqual(886)
    expect(await changedWhenOpenedAgain(drawings)).toEqual([])
  })

  it("300 random drawings, and 250 round modules whose pins moved", async () => {
    const released = await releasedCode()
    expect(await changedWhenOpenedAgain([...generatedDrawings(released, 760_000, 300), ...generatedDrawings(released, 42_000, 250, "module whose pins move")])).toEqual([])
  })

  it("3,000 drawings of a screen among tight neighbours, some of them moved by the upgrade", async () => {
    await loadAllDefs()
    expect(SCREENS.filter((id) => !getDef(id))).toEqual([])
    expect(await changedWhenOpenedAgain(tightDrawings(await releasedCode(), SCREENS, 3000, 7))).toEqual([])
  })

  it("1,000 drawings of every other module drawn anew, among tight neighbours", async () => {
    const modules = Object.keys(VERSION_5_PARTS).filter((id) => !BOARDS.includes(id) && !SCREENS.includes(id))
    expect(modules).toContain("led-ring-24")
    expect(await changedWhenOpenedAgain(tightDrawings(await releasedCode(), modules, 1000, 11))).toEqual([])
  })

  it("through a project file on disk", async () => {
    for (const { name, saved } of recordedDrawings().filter((_, i) => i % 40 === 0)) {
      const first = await opened(JSON.stringify(saved))
      let doc = first.doc
      for (const time of ["second", "third"]) {
        const read = await openedFile(await projectFile(name, doc), `${name}.emul`)
        if (!("doc" in read)) throw new Error(read.failure)
        expect.soft(schematicText(read.doc) === schematicText(first.doc), `${name}: the ${time} opening`).toBe(true)
        expect.soft(read.notes, `${name}: the ${time} opening`).toEqual([])
        doc = read.doc
      }
    }
  })
})
