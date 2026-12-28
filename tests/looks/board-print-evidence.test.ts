import { describe, expect, it } from "vitest"
import { layouts } from "@/schematic/boards/layouts"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import type { BoardLayout } from "@/schematic/boards/layout"
import { partPrintFaults, partPrints } from "../lib/part-prints"
import { evidenceFaults, printEvidence } from "../lib/print-evidence"
import { photo, textIn } from "../lib/sources"

const all: Record<string,BoardLayout> = { ...layouts,...moduleLayouts }

const naming = (quote: string) => textIn("arduino-uno-rev3e-sch","part D1",quote)

describe("print evidence", () => {
  it("every text printed on a board or module was read from a photo or a drawing", () => {
    expect(evidenceFaults(all)).toEqual([])
  })

  const faulty: [string,Record<string,BoardLayout>,typeof printEvidence,RegExp][] = [
    ["an invented text",{ ...all,"arduino-uno": { ...all["arduino-uno"],print: [...all["arduino-uno"].print,{ kind: "BoardText",text: "BEST BOARD",x: 43,y: 26,size: 1.2 }] } },printEvidence,/arduino-uno prints "BEST BOARD" without evidence/],
    ["an invented text on the plugged module",{ ...all,"open746i-c": { ...all["open746i-c"],daughter: { ...all["open746i-c"].daughter!,print: [...all["open746i-c"].daughter!.print,{ kind: "BoardText",text: "TURBO",x: 5,y: 5,size: 1.2 }] } } },printEvidence,/core746i prints "TURBO" without evidence/],
    ["an invented button caption",{ ...all,"arduino-uno": { ...all["arduino-uno"],parts: all["arduino-uno"].parts.map(p => p.ref === "RESET" ? { ...p,label: { text: "REBOOT" } } as never : p) } },printEvidence,/arduino-uno prints "REBOOT" without evidence/],
    ["an invented case marking",{ ...all,"arduino-uno": { ...all["arduino-uno"],parts: all["arduino-uno"].parts.map(p => p.ref === "F1" ? { ...p,print: { first: "99" } } as never : p) } },printEvidence,/arduino-uno prints "99" without evidence/],
    ["an invented caption on the plugged module",{ ...all,"open746i-c": { ...all["open746i-c"],parts: all["open746i-c"].parts.map(p => p.ref === "core:RESET" ? { ...p,label: { text: "RST" } } as never : p) } },printEvidence,/core746i prints "RST" without evidence/],
    ["a logo of another maker",{ ...all,"us-100": { ...all["us-100"],print: [...all["us-100"].print,{ kind: "BoardLogo",logo: "adafruit",x: 24,y: 12 }] } },printEvidence,/us-100 prints "logo adafruit" without evidence/],
    ["a row for a text nobody prints",all,{ ...printEvidence,"arduino-uno": { ...printEvidence["arduino-uno"],OLD: photo("arduino-uno") } },/arduino-uno has evidence for "OLD" but does not print it/],
    ["a row without a source",all,{ ...printEvidence,"arduino-uno": { ...printEvidence["arduino-uno"],R3: { photo: "Arduino Uno R3",url: "" } } },/arduino-uno "R3" gives no https address of the photo/],
    ["a document behind free print",all,{ ...printEvidence,"arduino-uno": { ...printEvidence["arduino-uno"],R3: naming("R3") } },/arduino-uno "R3" is proved by the text of a document/],
    ["a document behind a caption",all,{ ...printEvidence,"arduino-uno": { ...printEvidence["arduino-uno"],RESET: naming("RESET") } },/arduino-uno "RESET" is proved by the text of a document/],
    ["a document that does not name the chip",all,{ ...printEvidence,"arduino-uno": { ...printEvidence["arduino-uno"],M7: naming("1N4007") } },/arduino-uno "M7" quotes no words of the document that name it/],
    ["a document without a page",all,{ ...printEvidence,"arduino-uno": { ...printEvidence["arduino-uno"],M7: textIn("arduino-uno-rev3e-sch","","M7") } },/arduino-uno "M7" names no page, table, figure or part/],
    ["a board without rows",all,Object.fromEntries(Object.entries(printEvidence).filter(([id]) => id !== "netduino-plus-2")),/netduino-plus-2 prints "REV.A" without evidence/],
  ]
  it("reports a text without evidence, evidence without a text and evidence that proves nothing", () => {
    for (const [fault,boards,evidence,message] of faulty) expect.soft(evidenceFaults(boards,evidence).join("\n"),fault).toMatch(message)
  })

  it("every part prints what was read on that very part", () => {
    expect(partPrintFaults(all)).toEqual([])
  })

  const swapped = (id: string, one: string, two: string, field: "print" | "label" | "legend"): Record<string,BoardLayout> => {
    const { parts } = all[id]
    const [first,second] = [one,two].map(ref => parts.find(p => p.ref === ref) as unknown as Record<string,unknown>)
    const give = (from: Record<string,unknown>) => (p: BoardLayout["parts"][number]) => ({ ...p,[field]: from[field] }) as BoardLayout["parts"][number]
    return { ...all,[id]: { ...all[id],parts: parts.map(p => p.ref === one ? give(second)(p) : p.ref === two ? give(first)(p) : p) } }
  }

  const exchanged: [string,Record<string,BoardLayout>,RegExp][] = [
    ["the codes of two resistor arrays",swapped("arduino-uno","RN1","RN2","print"),/arduino-uno RN1 draws "102", the photo of this part reads "103"/],
    ["the names of two buttons",swapped("nucleo-f429zi","B1","B2","label"),/nucleo-f429zi B1 draws "RESET", the photo of this part reads "USER"/],
    ["the names of two lamps",swapped("open746i-c","base:D1","base:D2","label"),/open746i-c base:D1 draws "RXD", the photo of this part reads "TXD"/],
    ["the legends of two keys",swapped("keypad-4x4","K41","K43","legend"),/keypad-4x4 K41 draws "#", the photo of this part reads "\*"/],
  ]
  it("reports two parts that swapped their print, although the board still prints every text", () => {
    for (const [what,boards,message] of exchanged) {
      expect.soft(evidenceFaults(boards),what).toEqual([])
      expect.soft(partPrintFaults(boards).join("\n"),what).toMatch(message)
    }
  })

  it("reports a row name and a branch label that nobody read", () => {
    const { "base:P1": spi,...rest } = partPrints["open746i-c"]
    expect(partPrintFaults(all,{ ...partPrints,"open746i-c": { ...rest,"base:P1": spi.replace("SPI2 | SPI1","SPI1 | SPI2") } }).join()).toMatch(/base:P1 draws "SPI \| SPI2 \| SPI1"/)
    expect(partPrintFaults(all,{ ...partPrints,"rcwl-1601": {} }).join()).toMatch(/rcwl-1601 J1 draws "SCL \| Rx \| Tx \| SDA"/)
  })
})
