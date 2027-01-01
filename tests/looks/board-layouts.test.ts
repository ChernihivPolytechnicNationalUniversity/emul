import { describe, expect, it } from "vitest"
import { CATALOGUE } from "../../src/schematic/catalogue.gen"
import { smdLedColors } from "../../src/schematic/smd-led"
import { assemblyHeader, readBoard, sourceFor } from "../../src/schematic/boards/model"
import { byModel, layouts } from "../../src/schematic/boards/layouts"
import { partBody } from "../../src/schematic/boards/focus"
import { workingProfile } from "../../src/schematic/boards/profile"
import { outlinePoints } from "../../src/schematic/outline-points"

const aliases: Record<string, Record<string,string>> = {
  "nodemcu-devkit": { "J101": "USB", "S1": "RST", "S2": "FLASH" },
  "nodemcu-v3": { "U2:D3": "LED", "J1": "USB", "S1": "RST", "S2": "FLASH" },
  "d1-mini": { "LED1": "LED", "J1": "USB" },
  "d1-r1": { "S101": "RESET", "J1": "USB", "J2": "DC", "LED101": "ON", "LED102": "SCK", "MOD1:LED1": "LED" },
  "d1-r2": { "S101": "RESET", "J1": "USB", "J2": "DC", "LED101": "ON", "LED102": "SCK", "MOD1:LED1": "LED" },
  "m0s-dock": { J1: "USB", K1: "BOOT", D3: "PWR", D4: "IO27", D5: "IO28" },
  "pico-2": { J1: "USB", D2: "LED", SW1: "BOOTSEL" },
  "pico-2-w": { J1: "USB", D2: "LED", SW1: "BOOTSEL" },
  "arduino-uno": { RX: "RXLED", TX: "TXLED", X1: "DC", X2: "USB" },
  "arduino-nano": { SW1: "RESET", J3: "USB", RX: "RXLED", TX: "TXLED" },
  "weact-blackpill": { SW2: "BOOT0", SW3: "NRST", D2: "C13", D3: "PWR", J1: "USB" },
  "stm32f4-discovery": { CN1: "USB" },
  "nucleo-f429zi": { B2: "RESET", CN1: "USB" },
  "nucleo-l476rg": { B2: "RESET", CN1: "USB" },
  "olimex-stm32-e407": { PWR_JACK: "DC" },
  "netduino-plus-2": { SW1: "BTN", D2: "PWR", D3: "LED", D7: "ACT", J1: "DC", J3: "USB", J9: "ETH" },
  "open746i-c": {
    "base:P17": "BOOT0", "base:Power1": "DC", "core:USB.J1": "MUSB", "base:POW_LED1": "PWR",
    "base:D2": "RXLED", "base:D1": "TXLED", "base:USERLED1": "LED1", "base:USERLED2": "LED2",
    "base:USERLED3": "LED3", "base:USERLED4": "LED4", "core:POW_LED1": "MPWR", "core:VBUS_LED1": "MVBUS",
    "core:S1": "BOOT", "base:K1": "WAKEUP", "core:RESET": "MRESET",
  },
}

describe("board layouts", () => {
  it("publishes every active board once across the eighteen reviewed top faces", () => {
    const expected = CATALOGUE.filter(b => b.board && !b.retired).map(b => b.id).sort()
    expect(Object.values(layouts).flatMap(l => l.models).sort()).toEqual(expected)
    expect([...byModel.keys()].sort()).toEqual(expected)
    expect(Object.keys(layouts)).toHaveLength(18)
  })

  for (const [key,layout] of Object.entries(layouts)) {
    it(key + " survives JSON, preserves all reserved areas and accepts no custom geometry or actions", () => {
      expect(readBoard(JSON.parse(JSON.stringify(layout))), key).toEqual(layout)
      for (const [i,part] of layout.parts.entries()) {
        const parts = layout.parts.toSpliced(i,1,{ ...part, ...{ svg: "<path/>" } })
        expect.soft(() => readBoard({ ...layout,parts }),part.ref).toThrow("Unexpected assembly fields")
      }
      for (const [i,region] of layout.soon.entries()) {
        const patched = { ...region, bind: "RESET" }
        expect.soft(() => readBoard({ ...layout, soon: layout.soon.toSpliced(i,1) }), `${key} ${i} ${region.ref}`).toThrow("Missing reservations")
        expect.soft(() => readBoard({ ...layout, soon: layout.soon.toSpliced(i,1,patched) }), `${key} ${i} ${region.ref}`).toThrow("Unexpected assembly fields")
      }
      const profile = workingProfile(layout)
      expect(profile.outline, key).not.toMatch(/NaN|Infinity/)
      for (const hole of profile.openings) {
        expect(hole.x, `${key} ${hole.kind}`).toBeGreaterThanOrEqual(0)
        expect(hole.y, `${key} ${hole.kind}`).toBeGreaterThanOrEqual(0)
        expect(hole.x, `${key} ${hole.kind}`).toBeLessThanOrEqual(layout.width)
        expect(hole.y, `${key} ${hole.kind}`).toBeLessThanOrEqual(layout.height)
      }
    })

    it(key + " preserves pin ordering, electrical roles, pitch, indicator colours and physical assignments", () => {
      for (const p of layout.parts.flatMap(p => "bind" in p ? [p] : [])) expect.soft(p.bind,p.ref).toBe(aliases[key]?.[p.ref] ?? p.ref.split(":").at(-1))
      for (const id of layout.models) {
        const source = sourceFor(id)
        for (const p of layout.parts.filter(p => p.kind === "SmdLed")) {
          const led = source.parts.find(t => t.id === p.bind)
          expect.soft(led?.type === "led" && led.color,id+" "+p.ref).toBe(smdLedColors[p.color])
        }
        for (const p of layout.parts.filter(p => p.kind === "PinHeader" || p.kind === "TemporaryRibbon")) {
          const h = assemblyHeader(source,p)
          const horizontal = h.orientation === "Horizontal"
          const offsets = new Set<string>()
          h.rows.forEach((row,i) => row.forEach((pin,j) => {
            const pad = source.pins.find(contact => contact.id === pin.id)!
            const across = (i-(h.rows.length-1)/2)*(h.rowPitch ?? 1)
            const along = j-(row.length-1)/2
            const x = (p.x-(layout.frame?.x ?? 0))/2.54 + (horizontal ? along : across)
            const y = (p.y-(layout.frame?.y ?? 0))/2.54 + (horizontal ? -across : along)
            expect.soft(x,id+" "+pin.id+" x").toBeCloseTo(Math.round(x),8)
            expect.soft(y,id+" "+pin.id+" y").toBeCloseTo(Math.round(y),8)
            offsets.add([Math.round((x-pad.x)*1e6), Math.round((y-pad.y)*1e6)].join(","))
            expect.soft([pin.connectorPin,pin.kind,pin.mcu,pin.signal,pin.fn],id+" "+pin.id)
              .toEqual([pad.connectorPin,pad.kind,pad.mcu,pad.signal,pad.fn])
          }))
          expect.soft(offsets.size,id+" "+p.ref+" moves as a single bank").toBe(1)
        }
      }
    })
  }

  it("Open746I-C, MB997, MB1136 and the STM32-E407 assign each removable cap to the shipped circuit", () => {
    const bindings = Object.values(layouts).flatMap(l => l.parts.flatMap(p => p.kind === "Jumper" ? [[p.ref,p.links]] : []))
    const strip = (bank: number, n: number) => Object.fromEntries(Array.from({ length: n },(_,i) =>
      [`base:JMP${bank}.${2*i+1}-${2*i+2}`, [`JMP${bank}_${i+1}`]]))
    expect(Object.fromEntries(bindings)).toEqual({
      JP1: ["JP1"], JP3: ["JP3-E5V","JP3-U5V","JP3-VIN"], JP5: ["JP5","JP5"], JP6: ["JP6"], B0: ["B0","B0"], B1: ["B1","B1"], "PWR_SEL.1": ["PWR_DC"], "PWR_SEL.3": ["PWR_JTAG"], "PWR_SEL.5": ["PWR_OTG2"], "PWR_SEL.7": ["PWR_OTG1"], ...strip(2,4), ...strip(3,4), ...strip(4,5),
      "base:JMP5": ["JMP5_A5_PB8","JMP5_A5","JMP5_A4_PB9","JMP5_A4"], "base:JMP6.1-2": ["JMP6"],
      "core:POWER JMP": ["VBATJ","VREFJ"], "core:USB.P1.1-2": ["OTG_PWR"],
      "core:USB.P2.1-2": ["OTG_FLG"], "core:USB.P3.1-2": ["OTG_VBUS"],
    })
  })

  it("every board with a virtual COM port shows both its pins outside the USB socket", () => {
    for (const id of ["arduino-uno","arduino-nano","nucleo-f429zi","nucleo-l476rg","nodemcu-devkit","nodemcu-v3","d1-mini","d1-r1","d1-r2"]) {
      const board = byModel.get(id)!
      const serial = board.parts.filter(p => p.kind === "Pin" && p.bind.startsWith("VCP-"))
      expect.soft(serial.map(p => p.ref).sort(),id).toEqual(["VCP-RX","VCP-TX"])
      for (const p of serial) expect.soft(() => readBoard({ ...board, parts: board.parts.filter(item => item !== p) }),id+" without "+p.ref).toThrow(/VCP/)
    }
  })

  it("Open746I-C bounds allow only the mounted P15 tab and the Core746I profile with its true BOOT0 pad", () => {
    const open = layouts["open746i-c"]
    const tab = open.parts.find(p => p.ref === "base:P15")!
    expect(tab.kind).toBe("TemporaryRibbon")
    for (const patch of [{ kind:"PinHeader" },{ kind:"PinHeader",adapter:"P15" },{ ref:"base:P16" },{ angle:0 },{ placement:"End" }]) {
      expect.soft(() => readBoard({ ...open,parts:open.parts.map(p => p === tab ? { ...p,...patch } : p) })).toThrow(/Invalid (?:location|placement) base:P1[56]|Unexpected assembly fields/)
    }
    expect(tab.y).toBeGreaterThan(open.height)
    expect(open.soon.map(s => s.ref)).toEqual(["core:P1","base:P14"])
    expect(open.daughter).toMatchObject({ profile:"Core746I",x:33.4,y:15.15 })
    const { daughter,...carrier } = open
    expect.soft(() => readBoard(carrier)).toThrow("Missing Core746I")
    expect.soft(() => readBoard({ ...layouts["arduino-uno"],daughter })).toThrow("Unexpected daughterboard")
    for (const patch of [{ profile:"PCB" },{ x:50 },{ y:90 },{ parts:[] }]) {
      expect.soft(() => readBoard({ ...open,daughter:{ ...daughter,...patch } })).toThrow(/Core746I|Unexpected assembly fields/)
    }
    for (const [ref,y] of [["base:P15",open.height+17],["base:P15",143.51],["base:P17",83.82],["base:K1",156.21]] as const) {
      expect.soft(() => readBoard({ ...open,parts:open.parts.map(p => p.ref === ref ? { ...p,y } : p) }), `${ref} ${y}`).toThrow(/Core746I|Invalid location|straddle the board edge/)
    }
  })

  it("Open's S2 ends at the upper edge of the board and does not cross it, as on the photographs", () => {
    const { y,height,width,angle } = partBody(layouts["open746i-c"].parts.find(p => p.ref === "base:S2")!)
    const end = y-(angle % 180 ? width : height)/2
    expect(end).toBeGreaterThanOrEqual(0)
    expect(end).toBeLessThanOrEqual(.2)
  })

  it("Open keeps the measured WAKEUP, joystick and six key jumpers relative to its lower right edge", () => {
    const layout = layouts["open746i-c"]
    const offsets = (ref: string) => {
      const p = layout.parts.find(p => p.ref === ref)!
      return [layout.width-p.x,layout.height-p.y].map(n => Math.round(n*100)/100)
    }
    expect(offsets("base:K1")).toEqual([51.8,4.4])
    expect(offsets("base:S1")).toEqual([37.8,9.65])
    for (let i=0; i<6; i++) {
      const ref = i === 5 ? "base:JMP6.1-2" : `base:JMP4.${2*i+1}-${2*i+2}`
      expect(offsets(ref), `${i}`).toEqual([22.55,Number((15.2-2.54*i).toFixed(2))])
    }
  })

  it("retains the measured centre or edge distances of the switches after expanding the connector grid", () => {
    const part = (key:keyof typeof layouts, ref:string) => layouts[key].parts.find(p => p.ref === ref)!
    const uno = part("arduino-uno","RESET")
    expect([uno.x,uno.y]).toEqual([6.35,3.937])
    expect(layouts["open746i-c"].height-part("open746i-c","base:RESET").y).toBeCloseTo(4.4,5)
    expect(part("open746i-c","base:RESET").y).toBe(part("open746i-c","base:K1").y)
    for (const [board,dx] of [["nucleo-f429zi",71.6],["stm32f4-discovery",24]] as const) {
      const a = part(board,"B1"), b = part(board,"B2")
      expect(b.x-a.x, `${board} ${dx}`).toBeCloseTo(dx,2)
      expect(b.y, `${board} ${dx}`).toBe(a.y)
    }
    const reset = part("olimex-stm32-h405","RESET"), user = part("olimex-stm32-h405","BUT")
    expect(reset.x).toBe(user.x)
    expect(user.y-reset.y).toBeCloseTo(8.75,2)
    const nrst = part("weact-blackpill","SW3"), boot = part("weact-blackpill","SW2")
    expect(nrst.x).toBe(boot.x)
    expect(nrst.y).toBeLessThan(boot.y)
    expect(part("arduino-nano","SW1").x).toBeCloseTo(layouts["arduino-nano"].width/2,1)
    expect(part("netduino-plus-2","SW1").x).toBe(55.195)
  })

  it("WeAct BS31 keeps P1 and P2 seven pitches apart and SWD centred between their last contacts", () => {
    const layout = layouts["weact-blackpill"]
    const part = (ref: string) => layout.parts.find(p => p.ref === ref)!
    const [top,bottom,swd] = ["P1","P2","P3"].map(part)
    const pitch = 2.54
    expect.soft(bottom.y-top.y).toBeCloseTo(7*pitch,6)
    expect.soft(top.y).toBeCloseTo(layout.height-bottom.y,6)
    expect.soft(top.y).toBeLessThanOrEqual(2*pitch)
    expect.soft(layout.width).toBeLessThanOrEqual(22*pitch)
    expect.soft(Math.abs(swd.x-(top.x-9.5*pitch)-(45.88-1.4))).toBeLessThanOrEqual(pitch/2)
    expect.soft(swd.y).toBeCloseTo((top.y+bottom.y)/2,6)
    expect.soft(top).toMatchObject({ side:"Right" })
    expect.soft(bottom).toMatchObject({ side:"Left" })
    expect.soft(swd).toMatchObject({ side:"Right", showName:false })
    expect.soft(part("J1").x,"USB-C keeps its distance to the edge").toBeCloseTo(2.875,3)
    expect.soft(part("J1").y).toBe(part("U1").y)
    for (const [ref,x,y] of [["U1",26.3,10.4],["SW3",15.1,8],["SW2",15.1,12.7],
      ["KEY",41.1,12.3],["D2",41.8,5.6],["D3",41.8,15.4]] as const) {
      const p = part(ref)
      expect.soft(p.x-top.x,ref).toBeCloseTo(x-25.53,2)
      expect.soft(Math.abs(p.y-top.y-pitch/2-(y-2.77)),ref).toBeLessThan(.1)
    }
  })

  it("keeps the corner radii of the real boards and both break slots of the Nucleo boards open", () => {
    const corners = { "open746i-c":12.7, "weact-blackpill":.43, "stm32f4-discovery":.6, "nucleo-f429zi":2, "nucleo-l476rg":2 }
    for (const [id,r] of Object.entries(corners)) {
      const board = workingProfile(layouts[id as keyof typeof layouts])
      expect.soft(board.outline.split("a"+r+" "+r+" 0 0 1").length-1,id).toBe(4)
    }
    const square = layouts["olimex-stm32-h405"]
    expect.soft(workingProfile(square).outline,"olimex-stm32-h405").toBe(`M0 0h${square.width}v${square.height}h${-square.width}Z`)
    for (const [id,line] of [["nucleo-f429zi",25],["nucleo-l476rg",25.02]] as const) {
      const nucleo = workingProfile(layouts[id])
      const [left,right] = nucleo.openings.filter(o => o.kind === "Edge slot")
      expect.soft(left.x-left.length/2,id).toBeCloseTo(-1.02,5)
      expect.soft(right.x+right.length/2,id).toBeCloseTo(nucleo.width+1.02,5)
      const slots = nucleo.openings.filter(o => o.y === line).sort((a,b) => a.x-b.x)
      expect(slots,id).toHaveLength(4)
      for (let i=1;i<slots.length;i++) expect.soft(slots[i].x-slots[i-1].x,id).toBeGreaterThan((slots[i].length+slots[i-1].length)/2)
    }
  })

  it("keeps the foot of the Nucleo-64 33 mm wide and 2 mm deep (UM1724 Rev 17, figure 5)", () => {
    const layout = layouts["nucleo-l476rg"], { outline,width,height } = workingProfile(layout)
    const [to,toFoot,bottom,fromFoot,from,shoulder] = /H([\d.]+)L([\d.]+) ([\d.]+)H([\d.]+)L([\d.]+) ([\d.]+)H/.exec(outline)!.slice(1).map(Number)
    expect.soft(bottom).toBe(height)
    expect.soft(toFoot-fromFoot).toBeCloseTo(33,1)
    expect.soft(height-shoulder).toBeCloseTo(2,1)
    expect.soft(to-from).toBeGreaterThan(toFoot-fromFoot+3.9)
    expect.soft(width/2-(fromFoot+toFoot)/2).toBeCloseTo(35-29.975,1)
  })

  it("keeps the Uno and Netduino shield steps and notch at their physical depth as the rows spread", () => {
    for (const key of ["arduino-uno","netduino-plus-2"] as const) {
      const { width,outline } = workingProfile(layouts[key])
      const shoulder = Number(outline.match(/L([\d.]+) /)![1])
      expect.soft(width-shoulder,key).toBeCloseTo(2.54,5)
    }
    const inland = outlinePoints(workingProfile(layouts["netduino-plus-2"]).outline).filter(p => p.x > 0 && p.x < 20 && p.y > 5 && p.y < 30)
    expect.soft(Math.max(...inland.map(p => p.x)),"the notch of the Netduino board file").toBeCloseTo(9.62,2)
  })

  it("bounds the unused rows and columns on Open, Nano and Nucleo without changing the pin pitch", () => {
    const open = layouts["open746i-c"]
    expect.soft(Math.abs(open.width/open.height/(185/135)-1)).toBeLessThan(.02)
    expect.soft(open.height-135).toBeLessThan(2*2.54)
    expect.soft(layouts["arduino-nano"].width).toBeLessThanOrEqual(25.4)
    expect.soft(layouts["nucleo-f429zi"].width).toBeLessThanOrEqual(86.36)
    expect.soft(layouts["nucleo-l476rg"].width).toBeLessThanOrEqual(83.82)
  })
})
