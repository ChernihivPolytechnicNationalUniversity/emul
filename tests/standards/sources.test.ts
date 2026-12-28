import { describe, expect, it } from "vitest"
import { DOCS } from "@/schematic/datasheets/docs"
import { printEvidence } from "../lib/print-evidence"
import { printedNames } from "../lib/printed-names"
import { faultsOf, ownDocuments, ownPhotographs, photo, printIn, showsPrint, textIn, type OwnBoard, type Source } from "../lib/sources"

const board: OwnBoard = { ownBoard: "Arduino Uno R3",marking: "R3, made in Italy",checked: "2026-12-24",seen: "top side, left of the USB socket" }

const used = [...Object.values(printEvidence).flatMap(rows => Object.values(rows)),...Object.values(printedNames).flatMap(rows => Object.values(rows).flatMap(({ seen,document }) => [seen,document]))]
const withOthers = (source: Source | undefined): Source[] => source ? [source,...withOthers("also" in source ? source.also : undefined)] : []

describe("sources", () => {
  it.each<[string,Source,boolean]>([
    ["a photo with its address",photo("arduino-uno"),true],
    ["a board on the author's table",board,true],
    ["a figure or a silkscreen in a document",printIn("st-um1974","figure 4"),true],
    ["a table of a document, by its page",textIn("st-um1974","",undefined,53),false],
  ])("accepts %s",(_,source,print) => {
    expect(faultsOf(source)).toEqual([])
    expect(showsPrint(source)).toBe(print)
  })

  it.each<[string,Source,RegExp]>([
    ["a photo without a name",{ photo: "",url: "https://example.com/board" },/does not say what the photo shows/],
    ["a photo kept on one computer",{ photo: "Arduino Uno R3",url: "docs/photos/uno.jpg" },/no https address/],
    ["a board without its name",{ ...board,ownBoard: " " },/does not name the board/],
    ["a board without its marking",{ ...board,marking: "" },/tell its revision/],
    ["a board nobody dated",{ ...board,checked: "last week" },/no day/],
    ["a board with an impossible day",{ ...board,checked: "2026-13-45" },/no day/],
    ["a board without the place on it",{ ...board,seen: "" },/where on the board/],
    ["a board backed by a file on one computer",{ ...board,seen: "/home/me/uno.jpg" },/only one computer/],
    ["a document that is not listed",textIn("some-pdf","p. 3"),/neither in datasheets\/docs.ts nor in sources.ts/],
    ["a document without a place in it",textIn("st-um1974",""),/names no page/],
    ["a difference without a reason",{ ours: " " },/no reason/],
    ["a broken second source",{ ...photo("arduino-uno"),also: textIn("some-pdf","p. 3") },/some-pdf/],
  ])("refuses %s",(_,source,message) => {
    expect(faultsOf(source).join("\n")).toMatch(message)
  })

  it("a document is listed once, in full, and only while something cites it", () => {
    const all = used.flatMap(withOthers)
    const cited = new Set(all.flatMap(source => "cite" in source ? [source.cite.doc] : []))
    const shown = new Set(all.flatMap(source => "photo" in source ? [source.url] : []))
    const addresses = new Set(Object.values(DOCS).map(({ url }) => url))
    for (const [key,doc] of Object.entries(ownDocuments)) {
      expect.soft(doc.key,key).toBe(key)
      expect.soft(doc.url,key).toMatch(/^https:\/\//)
      expect.soft(DOCS[key] ?? (addresses.has(doc.url) ? doc.url : undefined),`${key} is already in datasheets/docs.ts`).toBeUndefined()
      expect.soft(cited.has(key),`${key} is cited by nothing`).toBe(true)
    }
    for (const [name,{ url }] of Object.entries(ownPhotographs)) expect.soft(shown.has(url),`${name} is used by nothing`).toBe(true)
  })
})
