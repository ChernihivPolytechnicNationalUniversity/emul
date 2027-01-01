import { branchedNames, fitHeaderCell, HEADER_FONT_CELLS, HEADER_LANE_CELLS, HEADER_SHROUD, HEADER_TABLE_GAP, headerGrid, headerNameFont, headerPinGap, orientHeader, orientPlacement, validateHeader, type Header, type HeaderPin, type HeaderRotation, type HeaderTable } from "@/schematic/pin-header"
import type { OrientedBox } from "@/schematic/oriented-box"
import { PRINTED_ADVANCE_EM } from "@/schematic/printed-text"
import type { ComponentDef } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import type { HeaderPart, Location } from "./layout"

export type HeaderExample = Header & { board: string; source: string; ref: string }
type Legend = Pick<Header, "caption" | "captionOffset" | "shroud" | "name" | "rowNames" | "rowNamesAt" | "rowNamesAcross" | "layout" | "span" | "table" | "placement" | "labelSide" | "unnamed">
type Legends = Record<string, string | Legend>

function pairedTable(ref: string, side: HeaderTable["side"], shared: readonly number[], labels: Record<number,string> = {}): HeaderTable {
  const id = (n: number) => ref + "-" + n
  const print: Record<number,string> = { 1: "3.3V", 2: "3.3V", ...labels }
  const merge = shared.map(n => {
    if (print[n]) print[n+1] = print[n]
    return [id(n),id(n+1)]
  })
  return { side, merge, labels: Object.fromEntries(Object.entries(print).map(([n,text]) => [id(Number(n)),text])) }
}

const open746: Legends = {
  P1: { name: "SPI", layout: "shared", rowNames: ["SPI2", "SPI1"] },
  P2: "USART3", P3: "QUADSPI",
  P4: { name: "I2C", layout: "shared", rowNames: ["I2C1", "I2C4"] },
  P5: { name: "I2S", layout: "individual", rowNames: ["I2S3", "I2S2"], rowNamesAt: "Start",
    table: pairedTable("P5","Left",[1,3,9,11,13,15],{ 9: "I2S_CLK", 11: "I2S_WS", 13: "I2S_SD", 15: "I2S_MCK" }) },
  P6: "SDMMC", P7: "CAN1", P8: "CAN2",
  P9: { name: "SAI1", layout: "individual", rowNames: ["SAI1_A","SAI1_B"],
    table: pairedTable("P9","Left",[1,3,9,11,13,15],{ 9: "SAI1_SCK", 11: "SAI1_FS", 13: "SAI1_SD", 15: "SAI1_MCLK" }) },
  P10: { name: "ULPI", layout: "individual",
    table: { ...pairedTable("P10","Right",[1,3],{ 5: "DATA7", 7: "DATA6", 9: "DATA5", 11: "DATA4", 12: "CLK\nOUT",
      13: "DATA3", 15: "DATA2", 17: "DATA1", 19: "DATA0" }), dividers: [["P10-18","P10-16"]] } },
  P11: { name: "ETH", layout: "individual", rowNames: ["1","2"], rowNamesAt: "Start", rowNamesAcross: true,
    table: pairedTable("P11","Left",[1,3],{ 7: "REF\nCLK", 8: "CRS" }) },
  P12: { name: "8BIT FMC", layout: "individual",
    table: pairedTable("P12","Right",[1,3],{ 6: "CE", 8: "RE", 10: "WE", 12: "R/B", 14: "A17", 16: "A16" }) },
  P13: { name: "DCMI", layout: "individual", table: { side: "Right", labels: { "P13-1": "3.3V" } } },
  P18: "P18", P19: "P19", P20: "P20", P21: "P21", P22: "P22", P23: "P23", P24: "P24",
  CN1: { name: "DIGITAL", layout: "individual", table: { side: "Left", frame: "Open", depths: [2.87,2.87,1.8,1.45,2.87,3.22,4.63,3.93,2.51,1.1] } },
  CN2: { name: "POWER", layout: "individual", span: [4,8] }, CN3: "AIN",
  CN4: { name: "DIGITAL", layout: "individual", table: { side: "Left", frame: "Open", depths: [1.1,2.51,2.51,1.1,2.51,1.1,2.16,2.16] } },
  CN5: "ICSP",
}

export const netduinoRows = {
  J2: ["D7","D6","D5","D4","D3","D2","D1","D0"],
  J4: ["SCL","SDA","AREF","GND1","D13","D12","D11","D10","D9","D8"],
  J5: ["A0","A1","A2","A3","A4","A5"],
  J6: ["NC","IOREF","RESET","3V3","5V","GND2","GND3","VIN"],
}

const netduinoNames = {
  J2: ["7", "6", "5", "4", "3", "2", "1", "0"],
  J4: ["SC", "SD", "", "GND", "13", "12", "11", "10", "9", "8"],
  J5: ["0", "1", "2", "3", "4", "5"],
  J6: ["", "IOREF", "/RESET", "3V3", "5V", "GND", "GND", "VIN"],
} satisfies Record<keyof typeof netduinoRows, string[]>

function stepped(ref: keyof typeof netduinoRows, depths: number[], caption: string, captionOffset = 0): Legend {
  const side = ref === "J4" || ref === "J2" ? "Left" : "Right"
  const labels = Object.fromEntries(netduinoRows[ref].map((id,i) => [id,netduinoNames[ref][i] || null]))
  return { name: ref, layout: "individual", caption, captionOffset, placement: "Side", labelSide: side, table: { side, frame: "Grid", depths, labels } }
}

const blackPill: Legends = { P1: "P1", P2: "P2", P3: "SWD" }
const nucleo144: Legends = { CN7: "CN7", CN8: "CN8", CN9: "CN9", CN10: "CN10" }
const nucleo144Print = { "CN8-5": "NRST", "CN8-7": "3V3", "CN8-9": "5V", "CN7-6": "AVDD" }

const nucleo64: Legends = {
  CN5: "CN5", CN6: { name: "POWER", layout: "individual", span: [4,8] }, CN8: "AIN", CN9: "CN9",
  CN7: { name: "CN7", layout: "individual", table: { side: "Right" } },
  CN10: { name: "CN10", layout: "individual", table: { side: "Left" } },
  CN11: { name: "CN11", layout: "individual", unnamed: ["CN11-1","CN11-2"] },
  CN12: { name: "CN12", layout: "individual", unnamed: ["CN12-1","CN12-2"] },
}

const nucleo64Print = {
  "CN5-10": "SCL/D15", "CN5-9": "SDA/D14", "CN5-8": "AVDD", "CN5-6": "SCK/D13", "CN5-5": "MISO/D12",
  "CN5-4": "PWM/MOSI/D11", "CN5-3": "PWM/CS/D10", "CN5-2": "PWM/D9",
  "CN6-3": "NRST", "CN6-4": "3V3", "CN6-5": "5V", "CN7-16": "+3.3V",
  "CN9-7": "PWM/D6", "CN9-6": "PWM/D5", "CN9-4": "PWM/D3", "CN9-2": "TX/D1", "CN9-1": "RX/D0",
}

const gasPins = { J1: "J1", J2: "J2" }

const inwardTables = (labels: Record<string, Record<string, string | null>>, merge?: HeaderTable["merge"]): Legends =>
  Object.fromEntries(Object.entries(labels).map(([name, names]) => {
    const side = name.startsWith("IO") ? "Left" as const : "Right" as const
    return [name, { name, layout: "individual", table: { side, frame: "Open", labels: names, ...name === "POWER" && merge && { merge } } }]
  }))
const unnamedRow = (name: string): Legend => ({ name, layout: "individual", unnamed: [1,2,3,4].map(n => `${name}-${n}`) })

export const legends: Record<string, Legends> = {
  "nodemcu-devkit": { J1: "J1", J2: "J2" },
  "nodemcu-v3": { L: "L", R: "R" },
  "d1-mini": { L: "L", R: "R" },
  "pico-2": { L: "L", R: "R", J2: "J2" },
  "pico-2-w": { L: "L", R: "R", J2: "J2" },
  "m0s-dock": { J3: "J3", J2: "J2", J4: "J4" },
  "d1-r1": inwardTables({
    IOH: { "IOH-10": "D15/SCL", "IOH-9": "D14/SDA", "IOH-8": null, "IOH-7": "GND", "IOH-6": "D13/SCK", "IOH-5": "D12/MISO", "IOH-4": "D11/MOSI", "IOH-3": "D10/SS", "IOH-2": "TX1/D9", "IOH-1": "D8" },
    IOL: { "IOL-8": "D11/MOSI/D7", "IOL-7": "D12/MISO/D6", "IOL-6": "D13/SCK/D5", "IOL-5": "D14/SDA/D4", "IOL-4": "D15/SCL/D3", "IOL-3": "D2", "IOL-2": "TX→D1", "IOL-1": "RX←D0" },
    POWER: { "POWER-1": null, "POWER-2": "5V", "POWER-3": "RESET", "POWER-4": "3.3V", "POWER-5": "5V", "POWER-6": "GND", "POWER-7": "GND", "POWER-8": "VIN" },
    AD: { "AD-1": "A0", "AD-2": null, "AD-3": null, "AD-4": null, "AD-5": null, "AD-6": null },
  }),
  "d1-r2": { ...inwardTables({
    IOH: { "IOH-10": "SCL/D1", "IOH-9": "SDA/D2", "IOH-8": null, "IOH-7": "GND", "IOH-6": "SCK/D5", "IOH-5": "MISO/D6", "IOH-4": "MOSI/D7", "IOH-3": "SS/D8", "IOH-2": "D7", "IOH-1": "D6" },
    IOL: { "IOL-8": "D5", "IOL-7": "D4", "IOL-6": "D3", "IOL-5": "SDA/D2", "IOL-4": "SCL/D1", "IOL-3": "D0", "IOL-2": "TX", "IOL-1": "RX" },
    POWER: { "POWER-1": null, "POWER-2": "IOREF", "POWER-3": "RST", "POWER-4": "3V3", "POWER-5": "5V", "POWER-6": "GND", "POWER-7": "GND", "POWER-8": "VIN" },
    AD: { "AD-1": "A0", "AD-2": null, "AD-3": null, "AD-4": null, "AD-5": "SDA", "AD-6": "SCL" },
  }, [["POWER-6", "POWER-7"]]), JP1: unnamedRow("JP1"), JP2: unnamedRow("JP2") },
  "arduino-uno": {
    POWER: { name: "POWER", layout: "individual", table: { side: "Right", frame: "Open", merge: [["POWER-6","POWER-7"]] } },
    AD: { name: "ANALOG IN", layout: "individual", table: { side: "Right", frame: "Open" } },
    IOH: "DIGITAL", IOL: "DIGITAL", ICSP: "ICSP",
  },
  "arduino-nano": { J1: "J1", J2: "J2", J4: "ICSP" },
  "weact-blackpill-f411": blackPill, "weact-blackpill-f401ce": blackPill, "weact-blackpill-f401cc": blackPill,
  "stm32f4-discovery": { P1: "P1", P2: "P2" },
  "nucleo-f429zi": nucleo144, "nucleo-f767zi": nucleo144,
  "nucleo-l476rg": nucleo64, "nucleo-f446re": nucleo64,
  "olimex-stm32-h405": {
    JTAG: { name: "JTAG", layout: "individual", labelSide: "Left", placement: "Side", shroud: "Left" },
    EXT1: { name: "EXT1", layout: "individual", table: { side: "Right" } },
    EXT2: { name: "EXT2", layout: "individual", table: { side: "Left", labels: { "EXT2-23": "+5V\nUSB" } } },
  },
  "olimex-stm32-e407": {
    PD: "PD", PE: "PE", PF: "PF", PG: "PG", CON1: "POWER", CON2: "ANALOG", CON3: "DIGITAL", CON4: "DIGITAL", BOOT: "BOOT", "3V_BAT": "3V_BAT",
    JTAG: { name: "JTAG", layout: "individual", labelSide: "Left", placement: "Side", shroud: "Left" },
    UEXT: { name: "UEXT", layout: "individual", labelSide: "Left", placement: "Side", shroud: "Left" },
  },
  "netduino-plus-2": {
    J2: stepped("J2",Array(8).fill(1.2),"Digital I/O",-3.69),
    J4: stepped("J4",[1.2,1.2,1.2,1.65,1.2,1.2,1.2,1.2,1.2,1.2],""),
    J5: stepped("J5",Array(6).fill(1.1),"Analog In"),
    J6: stepped("J6",[2.75,2.75,2.75,1.65,1.65,1.65,1.65,1.65],"Power",.85),
  },
  "open746i-c": open746,
  "hc-sr04": { J1: "J1" }, "hc-sr04-slow": { J1: "J1" }, "hc-sr04p": { J1: "J1" }, "parallax-ping": { J1: "J1" }, "rcwl-1601": { J1: "J1" }, "us-100": { J1: "J1" },
  "ky-040": { J1: "J1" },
  "mq-2": gasPins, "mq-2b": gasPins, "mq-5": gasPins, "mq-5b": gasPins, "mq-6": gasPins, "mq-4": gasPins, "mq-4b": gasPins, "mq-8": gasPins, "mq-7": gasPins, "mq-7b": gasPins, "mq-9": gasPins, "mq-9b": gasPins, "mq-3": gasPins, "mq-3b": gasPins, "mq135": gasPins, "mq136": gasPins, "mq137": gasPins, "mq138": gasPins, "mq131-l": gasPins, "mq131-h": gasPins,
  "fc22-mq-2": { J1: "J1" }, "fc22-mq-3": { J1: "J1" }, "fc22-mq-9": { J1: "J1" }, "fc22-mq135": { J1: "J1" },
  "waveshare-mq-2": { J1: "J1" }, "waveshare-mq-3": { J1: "J1" }, "waveshare-mq-5": { J1: "J1" }, "waveshare-mq-7": { J1: "J1" }, "waveshare-mq135": { J1: "J1" },
  "gravity-mq-2": { J1: "J1" }, "gravity-mq-3b": { J1: "J1" }, "gravity-mq-4": { J1: "J1" }, "gravity-mq-5": { J1: "J1" }, "gravity-mq-6": { J1: "J1" }, "gravity-mq-7b": { J1: "J1" }, "gravity-mq-8": { J1: "J1" }, "gravity-mq-9b": { J1: "J1" },
  "grove-mq-2": { J2: "J2" }, "grove-mq-3": { J2: "J2" }, "grove-mq-5": { J2: "J2" }, "grove-mq-9b": { J2: "J2" }, "ks0040": { J1: "J1" },
  "mq303b": { J1: "J1" }, "mq316": { J1: "J1" },
  "logic-analyser-8ch": { "2×5 header": { name: "INPUT", layout: "individual", unnamed: ["CH0","CH1","CH2","CH3","CH4","CH5","CH6","CH7","GND","GND2"] } },
  "keypad-4x4": { "8-pin header": "8-pin header" }, "jsn-sr04t": { J1: "J1" },
  "lcd7-f": { FFC: "FFC" },
  "lcd-1602": { "16-pin header": "16-pin header" }, "lcd-1602-i2c": { J1: "J1" },
  "oled-ssd1306-i2c": { J1: "J1" }, "oled-ssd1306-i2c-32": { J1: "J1" }, "oled-ssd1306-spi": { J1: "J1" },
  "usb-i2c-spi-ch341a": { P1: "P1" },
  "usb-uart-ch340g": { UART: "UART" }, "usb-uart-cp2102": { UART: "UART" }, "usb-uart-ft232rl": { UART: "UART" },
}

const printedNames: Record<string, Record<string, string>> = {
  "arduino-nano": { "J1-1": "TX1→", "J1-2": "RX0←", "J2-14": "3.3V" },
  "arduino-uno": { "POWER-8": "Vin" },
  "us-100": { VCC: "Vcc", TRIG: "Trig/Tx", ECHO: "Echo/Rx" },
  "nucleo-f429zi": nucleo144Print, "nucleo-f767zi": nucleo144Print,
  "nucleo-l476rg": nucleo64Print, "nucleo-f446re": nucleo64Print,
  "open746i-c": {
    "CN1-10": "SCL/D15", "CN1-9": "SDA/D14", "CN1-8": "AVDD", "CN1-7": "GND", "CN1-6": "SCK/D13", "CN1-5": "MISO/D12",
    "CN1-4": "PWM/MOSI/D11", "CN1-3": "PWM/CS/D10", "CN1-2": "PWM/D9", "CN1-1": "D8",
    "CN4-8": "D7", "CN4-7": "PWM/D6", "CN4-6": "PWM/D5", "CN4-5": "D4", "CN4-4": "PWM/D3", "CN4-3": "D2", "CN4-2": "TX/D1", "CN4-1": "RX/D0",
    "P3-3": "D0", "P3-4": "D1", "P3-6": "CD", "P3-7": "D2", "P3-8": "D3",
    "P7-3": "CANRX", "P7-4": "CANTX", "P8-3": "CANRX", "P8-4": "CANTX",
    "CN5-2": "VCC", "CN5-3": "CLK", "CN5-5": "NRST",
  },
}

const branches: Record<string, Record<string, readonly [string, string]>> = {
  "rcwl-1601": { TRIG: ["SCL", "Rx"], ECHO: ["Tx", "SDA"] },
}

export const powerRails = { ref: "P22–P24", rows: ["P23","P24","P22"] }

export function headerPins(def: ComponentDef, ref: string) {
  const ids = def.assembly?.headers[ref] ?? (def.id === "netduino-plus-2" ? netduinoRows[ref as keyof typeof netduinoRows] : undefined)
  return def.pins.filter(p => ids ? ids.includes(p.id) : p.connector === ref)
}

export function headerOf(def: ComponentDef, ref: string, legend: string | Legend): HeaderExample {
  const { rows, ...geometry } = headerGrid(headerPins(def,ref))
  const open = def.id === "open746i-c"
  return {
    board: def.id, source: def.name, ref, ...geometry, pitchMm: def.board || def.assembly ? MM_PER_CELL : undefined,
    ...typeof legend === "string" ? { name: legend, layout: "individual" as const } : legend,
    rows: rows.map(row => row.map((contact): HeaderPin => {
      const branch = branches[def.id]?.[contact.id]
      const pin = branch ? { ...contact, branches: branch } : contact
      const printed = printedNames[def.id]?.[pin.id]
      if (printed) return { ...pin, label: printed }
      if (open && pin.label === "3V3") return { ...pin, label: "3.3V" }
      if (pin.label) return pin
      if (pin.kind === "nc") return { ...pin, label: "NC" }
      const rail = open && powerRails.rows.includes(ref) && row.find(p => p.label)
      if (!rail) throw new Error(def.id + " missing legend for " + pin.id)
      return { ...pin, label: rail.label }
    })),
  }
}

function railsOf(def: ComponentDef): HeaderExample {
  const rows = powerRails.rows.map(ref => headerOf(def,ref,ref).rows[0].map(pin => pin.label === "3V3" ? { ...pin, label: "3.3V" } : pin))
  return {
    board: def.id, source: def.name, ref: powerRails.ref, name: "POWER",
    layout: "strips", orientation: "Horizontal", rowNames: rows.map(row => row[0].label), rows, pitchMm: MM_PER_CELL,
  }
}

const known = new WeakMap<ComponentDef, Map<string, HeaderExample>>()

export function boardHeader(def: ComponentDef, ref: string): HeaderExample | undefined {
  let headers = known.get(def)
  if (!headers) known.set(def,headers = new Map())
  const cached = headers.get(ref)
  if (cached) return cached
  const legend = legends[def.id]?.[ref]
  const header = def.id === "open746i-c" && ref === powerRails.ref ? railsOf(def) : legend !== undefined ? headerOf(def,ref,legend) : undefined
  if (header) headers.set(ref,header)
  return header
}

export function assemblyHeader(source: ComponentDef, part: (HeaderPart | { kind:"TemporaryRibbon" }) & Location): Header {
  const ref = part.ref.replace(/^base:/,"")
  if (part.kind === "TemporaryRibbon") return { name:ref,layout:"individual",...headerGrid(headerPins(source,ref)) }
  const header: Header | undefined = boardHeader(source,ref)
  if (!header) throw Error("Unknown header "+part.ref)
  const side = part.side ?? header.table?.side ?? header.labelSide ?? "Right"
  return { ...header, parallelNames: part.parallelNames, ...part.nameSize && { nameSize: part.nameSize/MM_PER_CELL }, labelSide: side, table: header.table ? { ...header.table,side } : part.table ? { side,frame:"Open" } : undefined }
}

export const seenTurn = ({ orientation }: Header, rotation: HeaderRotation, mirror: boolean) =>
  (rotation+(orientation === "Horizontal" ? mirror ? 90 : 270 : 0))%360 as HeaderRotation

export function seenHeader(source: ComponentDef, part: HeaderPart & Location, rotation: HeaderRotation, mirror = false) {
  const base = assemblyHeader(source,part)
  const turn = seenTurn(base,rotation,mirror)
  return { header: orientHeader(base,turn,mirror),placement: orientPlacement(part.placement ?? base.placement ?? "Side",turn) }
}

export type HeaderName = { header: string; pin: string; text: string; size: number; box: OrientedBox }

export function headerNames(source: ComponentDef, part: HeaderPart & Location): HeaderName[] {
  const header = assemblyHeader(source,part)
  const { rows,layout,rowPitch = 1,shroud,labelSide,orientation,unnamed } = header
  if (header.table || layout === "strips" || layout === "matrix") return []
  const last = rows.length-1
  const facing = layout === "individual" && last > 0 ? [[0,-1],[last,1]] : labelSide === "Left" ? [[0,-1]] : [[last,1]]
  const start = .5+last*rowPitch/2+(shroud ? HEADER_SHROUD.side : 0)+headerPinGap(header)
  return facing.flatMap(([row,side]) => rows[row].flatMap((pin,j) => {
    const text = header.positions?.[j] ?? pin.label
    if (!text || unnamed?.includes(pin.id)) return []
    const size = headerNameFont(header,text)*MM_PER_CELL
    const centre = (j-(rows[row].length-1)/2)*MM_PER_CELL
    const name = (text: string, size: number, from: number, across: number): HeaderName => {
      const width = text.length*PRINTED_ADVANCE_EM*size
      const out = side*((start+from)*MM_PER_CELL+(header.parallelNames ? size : width)/2), along = centre+across*MM_PER_CELL
      const at = orientation === "Horizontal" ? { x: part.x+along,y: part.y-out,angle: 270 } : { x: part.x+out,y: part.y+along,angle: 0 }
      return { header: part.ref,pin: pin.id,text,size,box: { ...at,angle: header.parallelNames ? orientation === "Horizontal" ? 0 : 270 : at.angle,width,height: .75*size } }
    }
    const branch = branchedNames(header,pin)
    return [name(text,size,0,0),...branch?.names.map(b => name(b.text,branch.font*MM_PER_CELL,b.start,b.across)) ?? []]
  }))
}

export function tableNames(source: ComponentDef, part: HeaderPart & Location): HeaderName[] {
  const header = assemblyHeader(source,part)
  const table = validateHeader(header)
  if (!table) return []
  const { rows,rowPitch = 1,shroud,orientation } = header
  const before = table.side === "Left", side = before ? -1 : 1
  const edge = .5+(rows.length-1)*rowPitch/2+(shroud ? HEADER_SHROUD.side : 0)+HEADER_TABLE_GAP
  return table.cells.flatMap(cell => {
    const lane = table.depths?.[cell.j] ?? HEADER_LANE_CELLS
    const fitted = fitHeaderCell(cell,HEADER_FONT_CELLS,lane)
    const lines = [...cell.lines.map(text => ({ text,font: fitted.font })),...cell.secondary ? [{ text: cell.secondary,font: fitted.secondaryFont }] : []]
    const out = side*(edge+lane*(before ? rows.length-cell.i-cell.w/2 : cell.i+cell.w/2))*MM_PER_CELL
    return lines.flatMap(({ text,font },k) => {
      if (!text) return []
      const along = (cell.j+cell.h/2-rows[0].length/2+(k-(lines.length-1)/2)*fitted.lineHeight)*MM_PER_CELL
      const size = font*MM_PER_CELL
      const at = orientation === "Horizontal" ? { x: part.x+along,y: part.y-out,angle: 270 } : { x: part.x+out,y: part.y+along,angle: 0 }
      return { header: part.ref,pin: cell.ids[0],text,size,box: { ...at,width: text.length*PRINTED_ADVANCE_EM*size,height: .75*size } }
    })
  })
}
