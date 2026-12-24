import { describe, expect, it } from "vitest"
import { layouts } from "@/schematic/boards/layouts"
import { coreBoot } from "@/schematic/boards/layout"
import { MODULE_COLUMNS } from "@/schematic/boards/core-module"
import { pinContacts } from "@/schematic/contacts"
import { examples } from "@/schematic/examples"
import { partBox } from "@/schematic/printed-text"
import { getDef } from "@/schematic/registry"
import type { Element, PartDef, Side } from "@/schematic/types"
import { MM_PER_CELL, USB_UNPLUGGED_GAP_MM, usbGeometry } from "@/schematic/usb-connectors"

const GRID = 24
const board = getDef("open746i-c")!
const layout = layouts["open746i-c"]
const model = board.model as Element[]
const pin = (id: string) => board.pins.find((p) => p.id === id)!
const part = (id: string) => board.parts.find((p) => p.id === id)!
const switchOf = (id: string) => part(id) as Extract<PartDef, { type: "switch" }>

const FACING: Record<string, Side> = {
  P2: "left", P8: "left", P7: "left", P4: "left", P13: "left", P6: "top", P3: "top", P22: "top", P5: "top",
  P11: "right", P1: "right", P9: "right", P12: "bottom", P10: "bottom",
}

describe("headers stand one cell in from the board's edge, facing it (the user's review, 2026-10-13)", () => {
  const right = layout.width / MM_PER_CELL
  const bottom = layout.height / MM_PER_CELL

  it.each(Object.entries(FACING))("%s leaves through the %s edge", (connector, edge) => {
    const pins = board.pins.filter((p) => p.connector === connector)
    expect(pins.length).toBeGreaterThan(0)
    for (const p of pins) expect(p.side, p.id).toBe(edge)
    const inward = pins.map((p) => ({ left: p.x, right: right - p.x, top: p.y, bottom: bottom - p.y })[edge])
    expect(Math.min(...inward)).toBeCloseTo(1, 6)
  })
})

describe("the module's pads", () => {
  it("are the nets the strips P18–P21 bring out", () => {
    const pads = new Set(Object.values(MODULE_COLUMNS).flatMap((names) => names.split(" ").filter((name) => /^P[A-I]\d+$/.test(name))))
    const strips = new Set(board.pins.filter((p) => /^P(18|19|20|21)-/.test(p.id) && p.mcu).map((p) => p.mcu!))
    expect(pads.size).toBe(140)
    expect([...pads].sort()).toEqual([...strips].sort())
  })

  it("BOOT0 is wired at P17-69 where the module brings it out, not at the boot switch's leg (Core746I schematic, P2 pin 69)", () => {
    const boot0 = pin("BOOT0")
    expect(boot0).toMatchObject({ connector: "P17", connectorPin: 69 })
    expect(Math.abs(boot0.x * MM_PER_CELL - layout.daughter!.x - coreBoot.x)).toBeLessThanOrEqual(MM_PER_CELL / 4)
    expect(Math.abs(boot0.y * MM_PER_CELL - layout.daughter!.y - coreBoot.y)).toBeLessThanOrEqual(MM_PER_CELL / 4)
    expect(Math.hypot(boot0.x - part("BOOT").x, boot0.y - part("BOOT").y)).toBeGreaterThan(5)
  })
})

describe("P15, the 7inch LCD's FFC, hangs clear below the board (2026-10-13)", () => {
  const lines = board.pins.filter((p) => p.connector === "P15")

  it("holds all forty lines in two rows below the board's edge", () => {
    expect(lines).toHaveLength(40)
    const rows = [1, 21].map((first) => new Set(lines.filter((p) => p.connectorPin! >= first && p.connectorPin! < first + 20).map((p) => p.y)))
    expect(rows.map((row) => row.size)).toEqual([1, 1])
    const [[near], [far]] = rows.map((row) => [...row])
    expect(far - near).toBe(1)
    expect(near).toBeGreaterThan(layout.height / MM_PER_CELL)
  })

  it("the LCD docks on it: in every example that carries the panel, all forty of its lines touch P15's", () => {
    const docked = examples.map((example) => [example.id, example.build(GRID)] as const).filter(([, doc]) => doc.objects.some((o) => o.def === "lcd7-f"))
    expect(docked.length).toBeGreaterThan(0)
    for (const [id, doc] of docked) {
      const lcd = doc.objects.find((o) => o.def === "lcd7-f")!
      expect([...pinContacts(doc.objects, GRID).groups.keys()].filter((key) => key.startsWith(`${lcd.id}:`)).length, id).toBe(40)
    }
  })
})

describe("S2, SW1 and BOOT are changeovers (Open746I-C schematic page 1; Core746I S1)", () => {
  it("S2's lever pivots on the common, as far from one end as from the other", () => {
    const { x, y, throws } = switchOf("S2")
    expect(Math.hypot(throws!.on.x - x, throws!.on.y - y)).toBeCloseTo(Math.hypot(throws!.off.x - x, throws!.off.y - y), 3)
    expect(Math.hypot(throws!.on.x - throws!.off.x, throws!.on.y - throws!.off.y)).toBeGreaterThan(0.5)
  })

  it("both of S2's positions switch onto 5Vin, from the jack or from the USART1 USB", () => {
    const s2 = model.filter((e): e is Extract<Element, { kind: "SW" }> => e.kind === "SW" && e.part === "S2")
    expect(s2.every((e) => e.b === "$5vin")).toBe(true)
    expect(s2.map((e) => [e.a, e.closed]).sort()).toEqual([["$5vdc", "on"], ["$u5vlim", "off"]])
  })

  it("nothing else on the board is a changeover but the seven Arduino selectors H6 to H12", () => {
    expect(board.parts.filter((p) => p.type === "switch" && p.throws).map((p) => p.id).sort()).toEqual(["BOOT", "H10", "H11", "H12", "H6", "H7", "H8", "H9", "S2", "SW1"])
  })
})

describe("JMP1 is a 0 Ω resistor soldered on the board, not a jumper (the lab's board, 2026-10-13; the schematic draws Header 2)", () => {
  it("is a fixed link that says why the schematic's Header 2 is not what the board carries", () => {
    expect(part("JMP1").type).toBe("link")
    for (const words of [/0 Ω/, /Header 2/, /not a jumper/]) expect(part("JMP1").label).toMatch(words)
  })

  it("SDMMC's CD pin is PC13 itself with no switch between them in the model", () => {
    expect(pin("P6-9")).toMatchObject({ mcu: "PC13", kind: "digital" })
    const shorts = model.filter((e): e is Extract<Element, { kind: "SHORT" }> => e.kind === "SHORT")
    expect(shorts.some((e) => ["P6-9", "P18-6"].every((id) => e.nodes.includes(id)))).toBe(true)
    expect(model.some((e) => e.kind === "SW" && e.part === "JMP1")).toBe(false)
  })
})

describe("the jumpers fitted on the lab's board (2026-10-13)", () => {
  const BRIDGE = [["JMP2_1", "VCP-TX", "TXD"], ["JMP2_2", "VCP-RX", "RXD"], ["JMP2_3", "VCP-CTS", "CTS"], ["JMP2_4", "VCP-RTS", "RTS"]] as const

  it("USART1 JMP: four level caps one pitch long, one row each from PA9 down", () => {
    const caps = BRIDGE.map(([cap]) => switchOf(cap))
    for (const cap of caps) expect([cap.vertical ?? false, cap.span, cap.initial], cap.id).toEqual([false, 1, { on: true }])
    expect(caps.map((cap) => [cap.x - caps[0].x, cap.y - caps[0].y])).toEqual([[0, 0], [0, 1], [0, 2], [0, 3]])
  })

  it.each(BRIDGE)("%s: the bridge's end of the cap is the pin %s, named %s", (cap, id, label) => {
    const { x, y, span } = switchOf(cap)
    expect(pin(id)).toMatchObject({ x: x + span, y, label, kind: "digital", connector: "JMP2", printed: true })
  })

  it("POWER JMP: two caps side by side, each from a 3.3 V pin to its own: VBAT on the left, VREF+ on the right", () => {
    const [vbat, vref] = [switchOf("VBATJ"), switchOf("VREFJ")]
    for (const cap of [vbat, vref]) expect([cap.vertical, cap.span, cap.initial], cap.id).toEqual([true, 1, { on: true }])
    expect([vref.x - vbat.x, vref.y - vbat.y]).toEqual([1, 0])
    expect(pin("VBAT")).toMatchObject({ x: vbat.x, y: vbat.y + vbat.span })
    expect(pin("VREF+")).toMatchObject({ x: vref.x, y: vref.y + vref.span })
  })

  it("repeated keys are one size: the joystick's five, and RESET with WAKEUP", () => {
    const size = (id: string) => (part(id) as Extract<PartDef, { type: "button" }>).size
    expect(new Set(["JOY_A", "JOY_B", "JOY_C", "JOY_D", "JOY_CTR"].map(size)).size).toBe(1)
    expect(size("RESET")).toBe(size("WAKEUP"))
  })
})

it.each(["USB", "MUSB"])("%s: a USB part's footprint is all it draws, its cable included (review, 2026-10-13)", (id) => {
  const usb = part(id) as Extract<PartDef, { type: "usb" }>
  const { mouth, reach } = usbGeometry(usb)
  const box = partBox(usb)!
  const drawn = { left: usb.x - box.x, right: box.x + box.w - usb.x, top: usb.y - box.y, bottom: box.y + box.h - usb.y }[usb.side]
  expect(drawn).toBeCloseTo((mouth + reach + USB_UNPLUGGED_GAP_MM) / MM_PER_CELL, 6)
})
