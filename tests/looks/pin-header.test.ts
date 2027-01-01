import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { headerTableLayout, headerTableSections } from "@/components/field/header-legend"
import { PinHeader } from "@/components/field/PinHeader"
import { seenHeader } from "@/schematic/boards/headers"
import type { Placement } from "@/schematic/boards/layout"
import { boardHeaders, cortexDebug, moduleHeaders, oneWire, powerBanks, servoBank, uartBank, xmega } from "@/schematic/boards/pin-header-catalogue"
import { boardLayoutOf } from "@/schematic/boards/seal"
import { branchedNames, contactNumber, headerNameReach, orientHeader, validateHeader, type Header, type HeaderTable } from "@/schematic/pin-header"
import { getDef } from "@/schematic/registry"
import printedTables from "../data/before-the-layouts/open746i-c-tables.json"

const draw = (header: Header) => renderToStaticMarkup(createElement(PinHeader, { header }))
const find = (board: string, ref: string) => boardHeaders.find(h => h.board === board && h.ref === ref)!

describe("PinHeader", () => {
  it("sizes an open strip to the printed names, including a blank and a shared ground, in every view", () => {
    const power = find("arduino-uno","POWER")
    const table = { ...power.table!,labels: { "POWER-1": null,"POWER-2": "D11/MOSI/D7" } }
    const strip = { ...power,table,nameSize: .5 }
    for (const turn of [0,90,180,270] as const) for (const mirror of [false,true]) {
      const header = orientHeader(strip,turn,mirror)
      const open = validateHeader(header)!
      const sections = headerTableSections(open,1,8,1,.59)
      const cells = sections.flatMap(section => section.cells)
      expect(cells, `${turn} ${mirror}`).toHaveLength(7)
      expect(cells.find(c => c.ids.includes("POWER-1"))?.lines, `${turn} ${mirror}`).toEqual([""])
      expect(cells.find(c => c.ids.includes("POWER-6"))?.h, `${turn} ${mirror}`).toBe(2)
      for (const { lane,cells } of sections) {
        for (const cell of cells) expect(cell.font, `${turn} ${mirror} ${lane}`).toBe(.5)
        for (const { lines: [name] } of cells.filter(cell => cell.lines[0])) expect(lane,name).toBeCloseTo(.3*name.length,8)
      }
      const name = "D11/MOSI/D7".length*.6*.5
      expect(headerNameReach(header,open.side)!, `${turn} ${mirror}`).toBeGreaterThan(.5+name)
      expect(headerNameReach(header,open.side)!, `${turn} ${mirror}`).toBeLessThan(1+name)
      const svg = renderToStaticMarkup(createElement(PinHeader,{ header,grid: 24,caption: "" }))
      expect(svg.match(/font-size="12"/g), `${turn} ${mirror}`).toHaveLength(7)
    }
    for (const patch of [{ frame: "Grid" as const },{ depths: Array(8).fill(2) },{ labels: { "POWER-2": "A\nB" } }])
      expect(() => validateHeader({ ...strip,table: { ...table,...patch } })).toThrow(/Fixed table names/)
  })

  it("keeps every complete board strip and all four module headers tied to their source pins", () => {
    const totals = [[5,38], [3,36], [3,44], [2,100], [4,100], [8,112], [3,72], [12,144], [4,32], [25,358], [2,30], [2,30], [2,16], [4,32], [6,40], [3,43], [3,43], [3,15]]
    const ids = new Set<string>()
    const boards = [...new Set(boardHeaders.map(h => h.board))]
    expect.soft(boards.map(id => {
      const group = boardHeaders.filter(h => h.board === id)
      return [group.length, group.flatMap(h => h.rows.flat()).length]
    })).toEqual(totals)
    expect.soft(moduleHeaders.map(h => h.rows.flat().length).sort((a,b) => a-b)).toEqual([8,10,16,16])
    for (const h of [...boardHeaders, ...moduleHeaders]) {
      const original = getDef(h.board)!
      const origin = original.pins.find(p => p.id === h.rows[0][0].id)!
      const svg = draw(h)
      expect.soft(svg.includes('data-header-name'), h.ref).toBe(!(h.board === "netduino-plus-2" && h.ref === "J4"))
      expect.soft(svg, h.ref).toContain('fill="var(--secondary)"')
      expect.soft(svg.match(/data-marker=/g)?.length, h.ref).toBe(h.rows.flat().length)
      for (const [i,row] of h.rows.entries()) for (const [j,p] of row.entries()) {
        const key = h.board + "/" + p.id
        expect.soft(ids.has(key), key).toBe(false)
        ids.add(key)
        const source = original.pins.find(pin => pin.id === p.id)!
        const cross = i * (h.rowPitch ?? 1)
        const offset = h.orientation === "Vertical" ? [cross, j] : [j, cross ? -cross : 0]
        expect.soft([source.x - origin.x, source.y - origin.y], key).toEqual(offset)
        expect.soft(p.kind, key).toBe(source.kind)
        expect.soft(p.label.trim(), key).not.toBe("")
        expect.soft(p.secondaryLabel, key).toBe(source.secondaryLabel)
      }
    }
  })

  it("numbers a new header across rows, along rows or around the perimeter", () => {
    for (const [order,expected] of [
      ["Interleaved", [[1,3,5],[2,4,6]]],
      ["Row by row", [[1,2,3],[4,5,6]]],
      ["Serpentine", [[1,2,3],[6,5,4]]],
    ] as const) {
      expect.soft([0,1].map(i => [0,1,2].map(j => contactNumber(order,2,3,i,j))), `${order}`).toEqual(expected)
      for (const rows of [1,2,3,4,5,6]) {
        const all = Array.from({ length: rows }, (_,i) => Array.from({ length: 40 }, (_,j) => contactNumber(order,rows,40,i,j)))
        expect.soft(all.flat().sort((a,b) => a-b), `${order} ${rows}`).toEqual(Array.from({ length: 40*rows }, (_,i) => i+1))
      }
    }
  })

  it("fits +5V_USB in the fixed EXT2 band without resizing any neighbour, pin or grid line", () => {
    const header = find("olimex-stm32-h405","EXT2")
    for (const turn of [0,90,180,270] as const) for (const mirror of [false,true]) {
      const bank = orientHeader(header,turn,mirror)
      for (const font of [0.4,0.5,0.59]) {
        const table = (label: string) => headerTableLayout(validateHeader({
          ...bank, table: { side: mirror ? "Left" : "Right", frame: "Grid", labels: { "EXT2-23": label } },
        })!,2,13,2,font)
        const { cells, ...geometry } = table("+5V_USB")
        const { cells: short, ...baseline } = table("5V")
        expect.soft(geometry, `${turn} ${mirror} ${font}`).toEqual(baseline)
        const isLong = (cell: typeof cells[number]) => cell.ids[0] === "EXT2-23"
        expect.soft(cells.filter(cell => !isLong(cell)), `${turn} ${mirror} ${font}`).toEqual(short.filter(cell => !isLong(cell)))
        for (const cell of cells.filter(cell => !isLong(cell))) expect.soft(cell.font, `${turn} ${mirror} ${font}`).toBe(font)
        const long = cells.find(isLong)!
        expect.soft(long.lines, `${turn} ${mirror} ${font}`).toEqual(["+5V_USB"])
        expect.soft(long.font, `${turn} ${mirror} ${font}`).toBeLessThan(font)
        expect.soft(long.font * 7 * 0.6, `${turn} ${mirror} ${font}`).toBeLessThanOrEqual(geometry.lane - 0.39)
      }
    }
  })

  it("uses the full span of a merged label and fits extra lines independently", () => {
    const signal = find("open746i-c","P9")
    const layout = headerTableLayout(validateHeader(signal)!,2,8,2,0.5)
    const shared = layout.cells.find(c => c.lines.includes("SAI1_MCLK"))!
    expect.soft(shared.w).toBe(2)
    expect.soft(shared.font).toBe(0.5)
    const header = find("olimex-stm32-h405","JTAG")
    const table = validateHeader({ ...header, table: { side: "Left" } })!
    const { cells, lane } = headerTableLayout(table,2,10,2,0.5)
    const node = cells.find(c => c.ids.includes("JTAG-11"))!
    expect.soft(node.font).toBeLessThan(0.5)
    expect.soft(node.secondary).toBe("10k→GND")
    const svg = draw({ ...header, table: { side: "Left" } })
    const note = svg.match(/font-size="([.0-9]+)"[^>]*data-secondary-label=""[^>]*>10k→GND/)
    expect.soft(Number(note?.[1]) / 24 * 7 * 0.6).toBeLessThanOrEqual(lane - 0.39)
  })

  it("fits the long inline label without letting it push out the bracket", () => {
    const header = { ...find("olimex-stm32-h405","EXT2"), table: undefined }
    const sample = (name: string) => draw({ ...header, rows: header.rows.map(row => row.map(p => p.id === "EXT2-23" ? { ...p, label: name } : p)) })
    const normal = sample("VDDA")
    const long = sample("+5V_USB")
    expect.soft(long.match(/viewBox="[^"]+"/)?.[0]).toBe(normal.match(/viewBox="[^"]+"/)?.[0])
    const font = (name: string) => Number([...long.matchAll(/<text [^>]*font-size="([.0-9]+)"[^>]*>([^<]+)/g)].find(m => m[2] === name)?.[1])
    expect.soft(font("+5V_USB")).toBeGreaterThan(0)
    expect.soft(font("+5V_USB")).toBeLessThan(font("VDDA"))
    expect.soft(font("VIN")).toBe(font("VDDA"))
  })

  it("keeps both H405 pull-down notes and the true NC cross on Uno", () => {
    const jtag = draw(find("olimex-stm32-h405", "JTAG"))
    expect.soft(jtag.match(/>10k→GND</g)).toHaveLength(2)
    expect.soft(jtag).not.toContain("data-nc=")
    expect.soft(draw(find("arduino-uno", "POWER"))).toContain("data-nc=")
  })

  it("prints the six Open tables, preserving all terminal identities through every turn and reflection", () => {
    for (const [ref, cells, shared] of [["P11",12,2], ["P9",10,6], ["P5",10,6], ["P10",18,2], ["P12",18,2], ["P13",24,0]] as const) {
      const header = find("open746i-c", ref)
      const ids = header.rows.flat().map(p => p.id).sort()
      for (const turn of [0,90,180,270] as const) for (const mirror of [false,true]) {
        const view = orientHeader(header, turn, mirror)
        const svg = draw(view)
        const legends = [...svg.matchAll(/data-cell="([^"]+)"/g)].map(m => m[1].split(" "))
        expect.soft(legends, ref).toHaveLength(cells)
        expect.soft(legends.filter(c => c.length > 1), ref).toHaveLength(shared)
        expect.soft(legends.flat().sort(), ref).toEqual(ids)
        expect.soft(svg.match(/data-marker=/g), ref).toHaveLength(ids.length)
      }
    }
  })

  it("matches every table label to the original printed Open artwork, including the row names", () => {
    for (const [ref,printed] of Object.entries(printedTables)) {
      const h = find("open746i-c",ref)
      const cells = validateHeader(h)!.cells
      expect.soft([h.name,...(h.rowNames ?? []),...cells.flatMap(c => c.lines)].sort(),ref).toEqual(printed)
    }
    const p4 = getDef("open746i-c")!.pins.filter(pin => pin.connector === "P4" && pin.signal?.startsWith("I2C4"))
    expect(p4).toHaveLength(3)
    for (const p of p4) expect.soft(p.note, `${p.id}`).not.toContain("I2C2")
  })

  it("shares only explicit cells, keeps line breaks and does not lose the individual function", () => {
    const eth = find("open746i-c","P11")
    const svg = draw(eth)
    expect.soft(svg).toContain('data-cell="P11-1 P11-2"')
    for (const label of ["3.3V","GND","MDIO","MDC","REF","CLK","CRS","NC"])
      expect.soft(svg.split(">" + label + "<"), label).toHaveLength(2)
    expect.soft(svg).toContain('data-nc=""')
    expect.soft(svg).toContain("ETH_CRS_DV")
    expect.soft(draw(find("open746i-c","P10"))).toContain("data-partition")
    const audio = draw(find("open746i-c","P9"))
    expect.soft(audio).toContain("SAI1_SCK_A")
    expect.soft(audio).toContain("SAI1_SCK_B")
    expect.soft(audio.split(">SAI1_SCK<")).toHaveLength(2)
    expect.soft(draw(find("arduino-uno","POWER")).split(">GND<")).toHaveLength(2)
  })

  it("rejects misleading or overlapping print cells and invalid dividers", () => {
    const h = find("open746i-c","P11")
    for (const merge of [[["P11-1","bad"]], [["P11-1","P11-3"]], [["P11-5","P11-6"]],
      [["P11-1","P11-2"],["P11-2","P11-1"]], [["P11-1","P11-1"]], [[]]]) {
      expect.soft(() => validateHeader({ ...h, table: { side: "Left", merge } })).toThrow(/table contact|table labels|table cells?|merge needs/i)
    }
    const invalid: Partial<HeaderTable>[] = [{ dividers: [["P11-1","P11-2"]] }, { dividers: [["P11-5","P11-9"]] },
      { labels: { "P11-1": " " } }, { labels: { bad: "ABC" } }]
    for (const patch of invalid) {
      expect.soft(() => validateHeader({ ...h, table: { side: "Left", ...patch } })).toThrow(/divider must separate|Empty table label|Unknown table contact/)
    }
  })

  it("keeps the ETH rails, XMega ranges and staggered pin labels on the intended contacts", () => {
    for (const angle of [0,90,180,270] as const) for (const mirror of [false,true]) {
      const silk = validateHeader(orientHeader(find("open746i-c","P11"),angle,mirror))!
      expect.soft(silk.cells.filter(c => c.w === 2).map(c => [c.lines[0],...c.ids]), `${angle} ${mirror}`).toEqual([
        ["3.3V","P11-1","P11-2"],["GND","P11-3","P11-4"],
      ])
      const bank = orientHeader({ ...xmega, stagger: true },angle,mirror)
      for (const { name, span } of bank.ranges!) {
        const signals = bank.rows.flatMap(row => row.slice(span[0]-1,span[1]).map(pin => pin.label))
        expect.soft(signals.sort(), `${angle} ${mirror} ${name}`).toEqual(Array.from({ length: 8 }, (_,i) => name.slice(0,2)+i))
      }
      expect.soft(draw(bank).match(/data-stagger=/g), `${angle} ${mirror}`).toHaveLength(12)
    }
    const range = xmega.ranges![0]
    expect(() => validateHeader({ ...xmega, ranges: [range,range] })).toThrow("Overlapping")
    expect(() => validateHeader({ ...xmega, ranges: [{ ...range, span: [1,14] }] })).toThrow("Invalid")
  })

  it("aligns the two I2C banks by position without merging their signals or copying the old silk", () => {
    const h = find("open746i-c", "P4")
    expect.soft(h.rowNames).toEqual(["I2C1", "I2C4"])
    expect.soft(h.rows.map(row => row.map(p => p.id))).toEqual([["P4-10","P4-8","P4-6","P4-4","P4-2"], ["P4-9","P4-7","P4-5","P4-3","P4-1"]])
    expect.soft(h.rows.map(row => row[2].signal)).toEqual(["I2C1_SDA", "I2C4_SDA"])
    expect.soft(draw(h).match(/>SDA</g)).toHaveLength(1)
    expect.soft(draw(find("open746i-c", "P5"))).toContain(">NC<")
    expect.soft(draw(find("open746i-c", "P5"))).toContain(">SDA<")
  })

  it("distinguishes three neighbouring strips from three or more rows in one housing", () => {
    expect.soft(draw(powerBanks).match(/data-header-body/g)).toHaveLength(3)
    expect.soft(powerBanks.rows.map(row => row[0].label)).toEqual(["3.3V", "GND", "5V"])
    for (const turn of [0,90,180,270] as const) {
      const rails = draw(orientHeader(powerBanks,turn))
      for (const label of ["3.3V","GND","5V"]) expect.soft(rails.split(">"+label+"<"), `${turn} ${label}`).toHaveLength(2)
    }
    expect.soft(draw(servoBank).match(/data-header-body/g)).toHaveLength(8)
    expect.soft(servoBank.rows[0].map(p => p.label)).toEqual(["SIG","VCC","GND"])
    for (const h of [oneWire, uartBank]) {
      expect.soft(h.rows.length, `${h.ref}`).toBeGreaterThan(2)
      expect.soft(draw(h).match(/data-header-body/g), `${h.ref}`).toHaveLength(1)
      expect.soft(draw(h).match(/data-row-name/g), `${h.ref}`).toHaveLength(h.rows.length)
    }
  })

  it("keeps CN2's bracket on supply pins 4 to 8 and every pin's identity in all eight orientations", () => {
    const base = find("open746i-c", "CN2")
    expect.soft(base.span).toEqual([4,8])
    for (const rotation of [0,90,180,270] as const) for (const mirror of [false,true]) {
      const turned = orientHeader(base,rotation,mirror)
      const [start,end] = turned.span!
      expect.soft(turned.rows[0].slice(start-1,end).map(p => p.connectorPin).sort(), `${rotation} ${mirror}`).toEqual([4,5,6,7,8])
      const h = orientHeader(oneWire,rotation,mirror)
      for (const [i,row] of h.rows.entries()) for (const [j,pin] of row.entries()) {
        const channel = Number(h.positions![j])
        const lane = ["VCC","OW","GND"].indexOf(h.rowNames![i])
        expect.soft(pin.connectorPin, `${rotation} ${mirror} ${i}`).toBe(channel * 3 + lane + 1)
      }
    }
  })

  it("keeps an arrow beside a pad pointing to that pad, or away from it, at every turn", () => {
    const nano = getDef("arduino-nano")!
    const pads = boardLayoutOf(nano)!.parts.find(part => part.ref === "J1") as Extract<Placement,{ kind: "PinHeader" }>
    for (const turn of [0,90,180,270] as const) for (const mirror of [false,true]) {
      const names = [...draw(seenHeader(nano,pads,turn,mirror).header).matchAll(/data-pin="([^"]+)"(?:(?!data-pin=).)*?<text[^>]*text-anchor="(start|end)"[^>]*>([^<]+)</gs)]
      expect.soft(names, `${turn} ${mirror}`).toHaveLength(15)
      const arrows = names.flatMap(([,pin,anchor,name]) => {
        const [arrow] = /[←→]/.exec(name) ?? [], padFollows = anchor === "end"
        return arrow ? [[pin,(arrow === "→") === padFollows ? "to the pad" : "from the pad",(padFollows ? name.at(-1) : name[0]) === arrow ? "beside it" : "across the name"]] : []
      })
      expect.soft(arrows.sort(),`at ${turn}${mirror ? " mirrored" : ""}`).toEqual([["J1-1","to the pad","beside it"],["J1-2","from the pad","beside it"]])
    }
  })

  it("leaves the Cortex key empty and keeps numbering past the missing seventh position", () => {
    const svg = draw(cortexDebug)
    expect.soft(svg.match(/data-marker=/g)).toHaveLength(9)
    expect.soft(svg).toContain('data-key="7"')
    expect.soft(svg).toContain('data-number="10"')
    expect.soft(svg).not.toContain('data-number="7"')
  })

  it("keeps a bracket visible on single positions and rejects invalid ranges", () => {
    const header = find("open746i-c", "CN2")
    for (const rotation of [0, 90, 180, 270] as const) for (const mirror of [false, true]) {
      const oriented = orientHeader({ ...header, span: [4,4] }, rotation, mirror)
      const [start, end] = oriented.span!
      expect.soft(start, `${rotation} ${mirror}`).toBe(end)
      expect.soft(oriented.rows[0][start - 1].id, `${rotation} ${mirror}`).toBe("CN2-4")
      expect.soft(draw(oriented), `${rotation} ${mirror}`).toContain("data-bracket")
    }
    for (const span of [[0,3], [3,9], [2,1], [1.5,3], [1,NaN]] as const) {
      expect.soft(() => validateHeader({ ...header, span })).toThrow("invalid label span")
    }
  })

  it("rejects absent names, duplicate contacts, broken grids and misleading shared legends", () => {
    const h = find("open746i-c", "P4")
    const [a,b] = h.rows
    for (const patch of [{ name: "  " }, { rows: [] }, { rows: [a, b.slice(1)] }, { rows: [a,a] },
      { rowNames: ["I2C1", ""] }, { rowNames: ["I2C1","I2C1"] }, { rowNames: undefined }]) {
      expect.soft(() => validateHeader({ ...h, ...patch })).toThrow(/visible name|rectangular pin grid|distinct ID|distinct name for every row/)
    }
    for (const patch of [{ label: "" }, { label: "ALERT" }, { kind: "nc" as const }, { secondaryLabel: "10k→GND" }]) {
      expect.soft(() => validateHeader({ ...h, rows: [a, [{ ...b[0], ...patch }, ...b.slice(1)]] })).toThrow(/distinct ID and a label|different signals at the same position|consistent label/)
    }
  })
})

describe("a header at any scale", () => {
  it("scales the full header as one drawing, including short labels, local fits, row captions and brackets", () => {
    for (const header of [...boardHeaders,...moduleHeaders,oneWire,powerBanks,servoBank,uartBank,xmega,cortexDebug]) {
      const sample = (grid: number) => {
        const svg = renderToStaticMarkup(createElement(PinHeader,{ header,grid }))
        const box = svg.match(/viewBox="([^"]+)"/)![1]
        const sizes = [...svg.matchAll(/<(text|tspan) [^>]*font-size="([^"]+)"/g)].map(([,tag,value]) => {
          const size = Number(value)
          return +(tag === "text" && size > 1 ? size/grid : size).toFixed(6)
        })
        return { box,sizes }
      }
      const reference = sample(12)
      expect(reference.sizes.length,header.name).toBeGreaterThan(0)
      for (const grid of [18.7,24,27.5,33.36,42,144]) expect(sample(grid),header.name+" at "+grid).toEqual(reference)
    }
  })
})

describe("box header", () => {
  const jtag = find("olimex-stm32-h405", "JTAG")

  it("wraps every contact and turns its key with the pins", () => {
    const wall = (header: Header) => {
      const svg = draw(header)
      const boxes = [...svg.matchAll(/<g data-shroud="\w+">(.*?)<\/g>/g)][0][1]
      return [...boxes.matchAll(/<rect x="([-\d.]+)" y="([-\d.]+)" width="([-\d.]+)" height="([-\d.]+)"/g)].map(m => m.slice(1).map(Number))
    }
    const count = jtag.rows[0].length
    const [outer, , key] = wall(jtag)
    expect(jtag.shroud).toBe("Left")
    expect(outer[0]).toBeLessThan(0)
    expect(outer[1]).toBeLessThan(0)
    expect(outer[2] + outer[0]).toBeGreaterThan(2)
    expect(outer[3] + outer[1]).toBeGreaterThan(count)
    expect(key[1] + key[3] / 2).toBeCloseTo(count / 2, 6)
    expect(key[0]).toBeLessThan(0)
    const mirrored = orientHeader(jtag, 0, true)
    expect(mirrored.shroud).toBe("Right")
    expect(wall(mirrored)[2][0]).toBeGreaterThan(1)
    expect(orientHeader(jtag, 180, false).shroud).toBe("Right")
    expect(orientHeader(orientHeader(jtag, 0, true), 0, true).shroud).toBe("Left")
  })

  it("exists only around two rows", () => {
    expect(() => validateHeader({ ...jtag, rows: [jtag.rows[0]], rowNames: undefined })).toThrow(/two rows/)
  })
})

describe("two more names on a branch", () => {
  const pin = (id: string, branches?: readonly [string, string]) => ({ id, label: id, kind: "digital" as const, branches })
  const header: Header = { name: "J1", layout: "individual", orientation: "Horizontal", nameSize: .47, rows: [[pin("Vcc"), pin("Trig", ["SCL", "Rx"])]] }

  it("prints both after a fork, first name on the side of the first pin", () => {
    const svg = draw(header)
    const branches = [...svg.matchAll(/data-branch="(\w+)"[^>]* y="([\d.]+)"/g)].map(([, name, y]) => [name, +y] as const)
    expect(branches.map(([name]) => name)).toEqual(["SCL", "Rx"])
    expect(branches[0][1]).toBeLessThan(branches[1][1])
    expect((branches[0][1] + branches[1][1]) / 2, "either side of the pin's row").toBeCloseTo(1.5)
    expect(svg.match(/data-fork=/g)).toHaveLength(1)
    const [far, near, across, end] = [...svg.match(/data-fork="" d="([^"]+)"/)![1].matchAll(/[MLV]([-\d.]+)(?: ([-\d.]+))?/g)].map(m => m.slice(1).map(Number))
    expect(far[0], "the arms leave the name").not.toBeCloseTo(near[0])
    expect((end[1] - far[1]) / (across[0] - near[1]), "and slant outward").toBeGreaterThan(1.5)
    expect(svg).toContain('aria-label="Trig, Trig SCL Rx"')
  })

  it("leaves room for the names in the drawing and in the reach of the header", () => {
    const plain = { ...header, rows: [[pin("Vcc"), pin("Trig")]] }
    expect(headerNameReach(header, "Right")! - headerNameReach(plain, "Right")!).toBeCloseTo(branchedNames(header, header.rows[0][1])!.reach - 4 * .6 * .47, 1)
    const height = (h: Header) => +draw(h).match(/viewBox="[-\d.]+ [-\d.]+ [\d.]+ ([\d.]+)"/)![1]
    expect(height(header)).toBeGreaterThan(height(plain) + .9)
  })

  it("refuses an empty name and a header that prints a table", () => {
    expect(() => validateHeader({ ...header, rows: [[pin("A", ["SCL", " "])]] })).toThrow(/two names/)
    expect(() => validateHeader({ ...header, nameSize: undefined, table: { side: "Right" } })).toThrow(/branch/)
  })
})
