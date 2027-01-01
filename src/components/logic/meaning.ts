import { w25qCommand } from "@/sim/w25q"
import { crc8 } from "@/sim/onewire"
import type { FrameLog, Packet } from "./frame-log"
import type { Protocol } from "./decoder-config"

/**
 * The analyser's second decoder layer: what a transaction means to the device it is addressed to
 * — an SSD1306 command list, an EEPROM write at an address, the text an HD44780 behind a PCF8574
 * is given, a DS18B20 temperature, the register an accelerometer or the ENC28J60 is asked for
 * (PulseView's stacked decoders, Saleae's high-level analysers). Most devices keep state between
 * transactions (an EEPROM's address counter, an LCD's half-sent nibble, the ENC28J60's register
 * bank), so a stack reads the rows in order, each one once.
 */

export type MeaningTone = "ok" | "error" | "note"
export type Meaning = { text: string; tone?: MeaningTone; device: string }

/** A device decoder: reads rows in order, keeps its state, and copies itself for rows still open. */
interface Stack {
  describe(p: Packet): Meaning | null
  clone(): Stack
}

export type StackId = "auto" | "auto-eeprom2" | "off" | "ssd1306" | "eeprom" | "eeprom2" | "lcd" | "ds18b20" | "lis302dl" | "lis3dsh" | "enc28j60" | "w25q"

/** What the picker offers for each bus: Auto routes by address where the bus has one. */
export const STACKS: Record<Exclude<Protocol, "none">, { id: StackId; label: string }[]> = {
  i2c: [
    { id: "auto", label: "Auto (by address)" },
    { id: "auto-eeprom2", label: "Auto, EEPROM 24C32+" },
    { id: "ssd1306", label: "SSD1306 OLED" },
    { id: "eeprom", label: "24C01–24C16 EEPROM" },
    { id: "eeprom2", label: "24C32–24C512 EEPROM" },
    { id: "lcd", label: "HD44780 via PCF8574" },
    { id: "off", label: "None" },
  ],
  spi: [
    { id: "off", label: "None" },
    { id: "lis3dsh", label: "LIS3DSH" },
    { id: "lis302dl", label: "LIS302DL" },
    { id: "enc28j60", label: "ENC28J60" },
    { id: "w25q", label: "W25Q flash" },
  ],
  onewire: [
    { id: "auto", label: "Auto (DS18B20)" },
    { id: "off", label: "None" },
  ],
  uart: [{ id: "off", label: "None" }],
}

const hex2 = (v: number) => `0x${v.toString(16).toUpperCase().padStart(2, "0")}`
const hex4 = (v: number) => `0x${v.toString(16).toUpperCase().padStart(4, "0")}`
const quote = (bytes: readonly number[]) => `"${bytes.map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : `\\x${b.toString(16).toUpperCase().padStart(2, "0")}`)).join("")}"`
const preview = (bytes: readonly number[], n = 6) =>
  bytes
    .slice(0, n)
    .map((b) => b.toString(16).toUpperCase().padStart(2, "0"))
    .join(" ") + (bytes.length > n ? " …" : "")

// --- SSD1306 (I²C) -----------------------------------------------------------------------------

/** SSD1306 commands with their argument bytes (datasheet rev 1.1 §9, Table 9-1). */
const SSD1306: Record<number, [string, number, ((a: number[]) => string)?]> = {
  0x81: ["Contrast", 1, (a) => hex2(a[0])],
  0x8d: ["Charge pump", 1, (a) => ((a[0] & 0x04) !== 0 ? "on" : "off")],
  0xa4: ["Display follows RAM", 0],
  0xa5: ["Entire display on", 0],
  0xa6: ["Normal", 0],
  0xa7: ["Inverse", 0],
  0xa8: ["Multiplex", 1, (a) => `1/${(a[0] & 0x3f) + 1}`],
  0xae: ["Display OFF", 0],
  0xaf: ["Display ON", 0],
  0xd3: ["Display offset", 1, (a) => String(a[0] & 0x3f)],
  0xd5: ["Clock", 1, (a) => `div ${(a[0] & 0x0f) + 1}, osc ${a[0] >> 4}`],
  0xd9: ["Pre-charge", 1, (a) => `${a[0] & 0x0f}/${a[0] >> 4}`],
  0xda: ["COM pins", 1, (a) => ((a[0] & 0x10) !== 0 ? "alternative" : "sequential") + ((a[0] & 0x20) !== 0 ? ", remap" : "")],
  0xdb: ["VCOMH", 1, (a) => hex2(a[0])],
  0xe3: ["NOP", 0],
  0x20: ["Addressing", 1, (a) => ["horizontal", "vertical", "page", "invalid"][a[0] & 3]],
  0x21: ["Columns", 2, (a) => `${a[0] & 0x7f}–${a[1] & 0x7f}`],
  0x22: ["Pages", 2, (a) => `${a[0] & 7}–${a[1] & 7}`],
  0xa0: ["Segment remap off", 0],
  0xa1: ["Segment remap", 0],
  0xc0: ["COM scan up", 0],
  0xc8: ["COM scan down", 0],
  0x2e: ["Scroll off", 0],
  0x2f: ["Scroll on", 0],
  0x26: ["Scroll right", 6],
  0x27: ["Scroll left", 6],
  0x29: ["Scroll up+right", 5],
  0x2a: ["Scroll up+left", 5],
  0xa3: ["Scroll area", 2, (a) => `rows ${a[0]}+${a[1]}`],
}

function ssd1306Name(c: number): [string, number, ((a: number[]) => string)?] | null {
  if (SSD1306[c]) return SSD1306[c]
  if (c <= 0x0f) return [`Column low ${c}`, 0]
  if (c <= 0x1f) return [`Column high ${c & 0x0f}`, 0]
  if (c >= 0x40 && c <= 0x7f) return [`Start line ${c & 0x3f}`, 0]
  if (c >= 0xb0 && c <= 0xb7) return [`Page ${c & 7}`, 0]
  return null
}

/**
 * The control byte before each run says what follows (§8.1.5.2): Co=0 a stream to the end of the
 * transaction, Co=1 one byte, then another control byte; D/C̅ data or commands. A command's
 * arguments may come in transactions of their own (Adafruit sends each byte with its own 0x00).
 */
class Ssd1306 implements Stack {
  private pending: { code: number; name: string; need: number; args: number[]; fmt?: (a: number[]) => string } | null = null

  clone() {
    const c = new Ssd1306()
    c.pending = this.pending && { ...this.pending, args: [...this.pending.args] }
    return c
  }

  describe(p: Packet): Meaning | null {
    if (p.addr === undefined) return null
    if (p.type === "Read") return p.data.length ? { device: "SSD1306", text: `status ${hex2(p.data[0])}: display ${(p.data[0] & 0x40) !== 0 ? "off" : "on"}` } : null
    if (p.flags.some((f) => f.text === "NACK addr")) return { device: "SSD1306", text: "nobody answers", tone: "error" }
    const items: string[] = []
    let dataBytes = 0
    let i = 0
    const command = (c: number) => {
      if (this.pending) {
        this.pending.args.push(c)
        if (this.pending.args.length === this.pending.need) {
          const { name, args, fmt } = this.pending
          items.push(fmt ? `${name} ${fmt(args)}` : `${name} ${args.map(hex2).join(" ")}`)
          this.pending = null
        }
        return
      }
      const def = ssd1306Name(c)
      if (!def) return void items.push(`? ${hex2(c)}`)
      const [name, need, fmt] = def
      if (need === 0) items.push(name)
      else this.pending = { code: c, name, need, args: [], fmt }
    }
    while (i < p.data.length) {
      const ctrl = p.data[i++]
      const co = (ctrl & 0x80) !== 0
      const isData = (ctrl & 0x40) !== 0
      const take = co ? p.data.slice(i, i + 1) : p.data.slice(i)
      i += take.length
      if (isData) dataBytes += take.length
      else take.forEach(command)
    }
    if (dataBytes) items.push(`GDDRAM ← ${dataBytes} B`)
    if (this.pending) items.push(`${this.pending.name} …`)
    return items.length ? { device: "SSD1306", text: items.join("; ") } : null
  }
}

// --- 24Cxx EEPROM (I²C) ------------------------------------------------------------------------

/**
 * The address counter (DS21709 §7, §8): a write sets it from its word address and moves it past
 * every byte; a read with no address first reads from where it stands. 24C01–24C16 take one
 * address byte and the block in the device address' low bits; 24C32 and up take two. While a write
 * is being programmed the chip answers nothing: a NACKed address is the master polling for it.
 */
class Eeprom implements Stack {
  private pointer: number | null = null
  private readonly wide: boolean
  constructor(wide: boolean) {
    this.wide = wide
  }

  clone() {
    const c = new Eeprom(this.wide)
    c.pointer = this.pointer
    return c
  }

  describe(p: Packet): Meaning | null {
    if (p.addr === undefined) return null
    const device = this.wide ? "24C32+" : "24Cxx"
    if (p.flags.some((f) => f.text === "NACK addr")) return { device, text: "busy: write cycle (ACK polling)", tone: "note" }
    if (p.type === "Read") {
      const at = this.pointer
      if (this.pointer !== null) this.pointer += p.data.length
      return { device, text: `read ${p.data.length} B @ ${at === null ? "current" : hex4(at)}${p.data.length ? `: ${preview(p.data)}` : ""}` }
    }
    const n = this.wide ? 2 : 1
    if (p.data.length < n) return null
    const word = this.wide ? (p.data[0] << 8) | p.data[1] : p.data[0]
    const at = this.wide ? word : ((p.addr & 7) << 8) | word
    const bytes = p.data.slice(n)
    this.pointer = at + bytes.length
    return bytes.length ? { device, text: `write ${bytes.length} B @ ${hex4(at)}: ${preview(bytes)}` } : { device, text: `address → ${hex4(at)}` }
  }
}

// --- HD44780 behind a PCF8574 (I²C) ------------------------------------------------------------

/**
 * The common backpack: P0 RS, P1 R/W, P2 E, P3 backlight, P4–P7 D4–D7 (as the part on the field
 * wires it, hd44780.ts). E falling latches a nibble; two make a byte in 4-bit mode. The init
 * sequence's lone 0x3 nibbles and the 0x2 that switches to 4-bit are read as what they are
 * (HD44780U Figure 24). A capture that starts between the two halves of a byte finds its feet at
 * the next change of RS, which the two halves of one byte always share.
 */
class Lcd implements Stack {
  private lastPort: number | null = null
  private high: { nibble: number; rs: boolean } | null = null
  private backlight: boolean | null = null
  /** The last strobe was an 8-bit-mode function set of the init: a 0x2 next switches to 4-bit. */
  private afterInit = false

  clone() {
    const c = new Lcd()
    c.lastPort = this.lastPort
    c.high = this.high && { ...this.high }
    c.backlight = this.backlight
    c.afterInit = this.afterInit
    return c
  }

  private static command(v: number): string {
    if (v === 0x01) return "Clear"
    if ((v & 0xfe) === 0x02) return "Home"
    if ((v & 0xfc) === 0x04) return `Entry ${(v & 2) !== 0 ? "→" : "←"}${(v & 1) !== 0 ? " shift" : ""}`
    if ((v & 0xf8) === 0x08) return `Display ${(v & 4) !== 0 ? "on" : "off"}, cursor ${(v & 2) !== 0 ? "on" : "off"}, blink ${(v & 1) !== 0 ? "on" : "off"}`
    if ((v & 0xf0) === 0x10) return `${(v & 8) !== 0 ? "Shift display" : "Move cursor"} ${(v & 4) !== 0 ? "→" : "←"}`
    if ((v & 0xe0) === 0x20) return `Function ${(v & 0x10) !== 0 ? "8-bit" : "4-bit"}, ${(v & 8) !== 0 ? "2 lines" : "1 line"}, ${(v & 4) !== 0 ? "5×10" : "5×8"}`
    if ((v & 0xc0) === 0x40) return `CGRAM ${hex2(v & 0x3f)}`
    const a = v & 0x7f
    return a >= 0x40 ? `Cursor row 1 col ${a - 0x40}` : `Cursor row 0 col ${a}`
  }

  describe(p: Packet): Meaning | null {
    if (p.addr === undefined || p.type !== "Write") return null
    if (p.flags.some((f) => f.text === "NACK addr")) return { device: "PCF8574", text: "nobody answers", tone: "error" }
    const items: string[] = []
    let text: number[] = []
    const flushText = () => {
      if (text.length) items.push(quote(text))
      text = []
    }
    for (const port of p.data) {
      const bl = (port & 0x08) !== 0
      if (this.backlight !== null && bl !== this.backlight) {
        flushText()
        items.push(`backlight ${bl ? "on" : "off"}`)
      }
      this.backlight = bl
      const prev = this.lastPort
      this.lastPort = port
      // E falls: the module latches the nibble on D4–D7 (from the port as it was while E was high).
      if (prev === null || (prev & 0x04) === 0 || (port & 0x04) !== 0) continue
      if ((prev & 0x02) !== 0) {
        flushText()
        items.push("read busy flag")
        continue
      }
      const nibble = prev >> 4
      const rs = (prev & 0x01) !== 0
      if (!this.high) {
        // In 8-bit mode the module takes each strobe whole: the init's 0x3s, and the 0x2 after them.
        if (!rs && (nibble === 0x3 || (nibble === 0x2 && this.afterInit))) {
          flushText()
          items.push(nibble === 0x3 ? "Init: 8-bit" : "Init: → 4-bit")
          this.afterInit = nibble === 0x3
          continue
        }
        this.afterInit = false
        this.high = { nibble, rs }
        continue
      }
      // Both halves of a byte carry the same RS: a change means the pairing is a nibble out (the
      // capture began between two halves). This strobe starts the next byte instead.
      if (this.high.rs !== rs) {
        flushText()
        items.push("(resync)")
        this.high = { nibble, rs }
        continue
      }
      const v = (this.high.nibble << 4) | nibble
      const isData = this.high.rs
      this.high = null
      if (isData) text.push(v)
      else {
        flushText()
        items.push(Lcd.command(v))
      }
    }
    flushText()
    return items.length ? { device: "HD44780", text: items.join("; ") } : null
  }
}

// --- DS18B20 (1-Wire) --------------------------------------------------------------------------

const DS18B20: Record<number, string> = {
  0x44: "Convert T",
  0xbe: "Read scratchpad",
  0x4e: "Write scratchpad",
  0x48: "Copy scratchpad",
  0xb8: "Recall E²",
  0xb4: "Read power supply",
}

/**
 * The function command after the ROM layer, and what it reads (DS18B20 datasheet, Table 1 and
 * Figure 7): the scratchpad's temperature as a signed 1/16 °C count, its resolution, its CRC.
 * 85 °C is the power-on value: a read before any conversion.
 */
class Ds18b20 implements Stack {
  clone() {
    return new Ds18b20()
  }

  describe(p: Packet): Meaning | null {
    if (p.flags.some((f) => f.text === "no presence")) return { device: "1-Wire", text: "no device answers the reset", tone: "error" }
    const skip = p.type === "MATCH ROM" || p.type === "READ ROM" ? 8 : 0
    const rom = p.data.slice(0, skip)
    const romText =
      skip === 8 && rom.length === 8
        ? `ROM ${hex2(rom[0])}-${rom
            .slice(1, 7)
            .reverse()
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("")}`
        : ""
    const rest = p.data.slice(skip)
    if (!rest.length) return romText ? { device: "1-Wire", text: romText } : null
    const fn = rest[0]
    const name = DS18B20[fn]
    if (!name) return { device: "DS18B20", text: `${romText ? `${romText}; ` : ""}function ${hex2(fn)}?`, tone: "error" }
    const at = romText ? `${romText}; ` : ""
    if (fn === 0xbe && rest.length >= 3) {
      const raw = (((rest[2] << 8) | rest[1]) << 16) >> 16
      const temp = raw / 16
      const sp = rest.slice(1, 10)
      const bits = sp.length >= 5 ? 9 + ((sp[4] >> 5) & 3) : null
      const crc = sp.length === 9 ? (crc8(sp, 8) === sp[8] ? "CRC ok" : "CRC BAD") : null
      const tone: MeaningTone | undefined = crc === "CRC BAD" ? "error" : temp === 85 ? "note" : "ok"
      const parts = [`${name}: ${temp.toFixed(4).replace(/0+$/, "").replace(/\.$/, "")} °C`, ...(bits ? [`${bits}-bit`] : []), ...(crc ? [crc] : []), ...(temp === 85 ? ["power-on value"] : [])]
      return { device: "DS18B20", text: at + parts.join(", "), tone }
    }
    if (fn === 0x4e && rest.length >= 4) return { device: "DS18B20", text: `${at}${name}: TH ${(rest[1] << 24) >> 24} °C, TL ${(rest[2] << 24) >> 24} °C, ${9 + ((rest[3] >> 5) & 3)}-bit` }
    if (fn === 0xb4 && rest.length >= 2) return { device: "DS18B20", text: `${at}${name}: ${rest[1] ? "external" : "parasite"}` }
    return { device: "DS18B20", text: at + name }
  }
}

// --- LIS302DL / LIS3DSH (SPI) ------------------------------------------------------------------

const LIS302DL_REGS: Record<number, string> = {
  0x0f: "WHO_AM_I",
  0x20: "CTRL_REG1",
  0x21: "CTRL_REG2",
  0x22: "CTRL_REG3",
  0x23: "HP_FILTER_RESET",
  0x27: "STATUS_REG",
  0x29: "OUT_X",
  0x2b: "OUT_Y",
  0x2d: "OUT_Z",
  0x30: "FF_WU_CFG_1",
  0x31: "FF_WU_SRC_1",
  0x32: "FF_WU_THS_1",
  0x33: "FF_WU_DURATION_1",
  0x34: "FF_WU_CFG_2",
  0x35: "FF_WU_SRC_2",
  0x36: "FF_WU_THS_2",
  0x37: "FF_WU_DURATION_2",
  0x38: "CLICK_CFG",
  0x39: "CLICK_SRC",
  0x3b: "CLICK_THSY_X",
  0x3c: "CLICK_THSZ",
  0x3d: "CLICK_TimeLimit",
  0x3e: "CLICK_Latency",
  0x3f: "CLICK_Window",
}

const LIS3DSH_REGS: Record<number, string> = {
  0x0c: "OUT_T",
  0x0d: "INFO1",
  0x0e: "INFO2",
  0x0f: "WHO_AM_I",
  0x10: "OFF_X",
  0x11: "OFF_Y",
  0x12: "OFF_Z",
  0x13: "CS_X",
  0x14: "CS_Y",
  0x15: "CS_Z",
  0x16: "LC_L",
  0x17: "LC_H",
  0x18: "STAT",
  0x19: "PEAK1",
  0x1a: "PEAK2",
  0x1b: "VFC_1",
  0x1c: "VFC_2",
  0x1d: "VFC_3",
  0x1e: "VFC_4",
  0x1f: "THRS3",
  0x20: "CTRL_REG4",
  0x21: "CTRL_REG1",
  0x22: "CTRL_REG2",
  0x23: "CTRL_REG3",
  0x24: "CTRL_REG5",
  0x25: "CTRL_REG6",
  0x26: "STATUS",
  0x27: "STATUS",
  0x28: "OUT_X_L",
  0x29: "OUT_X_H",
  0x2a: "OUT_Y_L",
  0x2b: "OUT_Y_H",
  0x2c: "OUT_Z_L",
  0x2d: "OUT_Z_H",
  0x2e: "FIFO_CTRL",
  0x2f: "FIFO_SRC",
}

/**
 * ST's accelerometers' SPI frame (LIS302DL §6.2.1, LIS3DSH §6.2): bit 7 R/W̅, then the register;
 * on the LIS302DL bit 6 is MS (auto-increment), the LIS3DSH has a 7-bit address and increments by
 * CTRL_REG6.ADD_INC instead. Reads take MISO, writes MOSI, from the second word on.
 */
class Lis implements Stack {
  private readonly model: "lis302dl" | "lis3dsh"
  constructor(model: "lis302dl" | "lis3dsh") {
    this.model = model
  }

  clone() {
    return new Lis(this.model)
  }

  describe(p: Packet): Meaning | null {
    if (!p.data.length) return null
    const device = this.model === "lis302dl" ? "LIS302DL" : "LIS3DSH"
    const head = p.data[0]
    const read = (head & 0x80) !== 0
    const reg = this.model === "lis302dl" ? head & 0x3f : head & 0x7f
    const multi = this.model === "lis302dl" && (head & 0x40) !== 0
    const names = this.model === "lis302dl" ? LIS302DL_REGS : LIS3DSH_REGS
    const name = names[reg] ?? hex2(reg)
    const values = (read ? (p.dataIn ?? []) : p.data).slice(1)
    if (!values.length) return { device, text: `${read ? "read" : "write"} ${name}` }
    const shown = values.length === 1 ? hex2(values[0]) : preview(values, 8)
    const who = reg === 0x0f && read ? (values[0] === (this.model === "lis302dl" ? 0x3b : 0x3f) ? " ✓" : " (not this part)") : ""
    return { device, text: `${read ? "read" : "write"} ${name}${multi || values.length > 1 ? ` ×${values.length}` : ""}: ${shown}${who}`, tone: who === " (not this part)" ? "error" : undefined }
  }
}

// --- ENC28J60 (SPI) ----------------------------------------------------------------------------

const ENC_COMMON: Record<number, string> = { 0x1b: "EIE", 0x1c: "EIR", 0x1d: "ESTAT", 0x1e: "ECON2", 0x1f: "ECON1" }
const ENC_BANKS: Record<number, string>[] = [
  Object.fromEntries(
    [
      "ERDPTL",
      "ERDPTH",
      "EWRPTL",
      "EWRPTH",
      "ETXSTL",
      "ETXSTH",
      "ETXNDL",
      "ETXNDH",
      "ERXSTL",
      "ERXSTH",
      "ERXNDL",
      "ERXNDH",
      "ERXRDPTL",
      "ERXRDPTH",
      "ERXWRPTL",
      "ERXWRPTH",
      "EDMASTL",
      "EDMASTH",
      "EDMANDL",
      "EDMANDH",
      "EDMADSTL",
      "EDMADSTH",
      "EDMACSL",
      "EDMACSH",
    ].map((n, i) => [i, n]),
  ),
  {
    ...Object.fromEntries(
      [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [
        [i, `EHT${i}`],
        [i + 8, `EPMM${i}`],
      ]),
    ),
    0x10: "EPMCSL",
    0x11: "EPMCSH",
    0x14: "EPMOL",
    0x15: "EPMOH",
    0x18: "ERXFCON",
    0x19: "EPKTCNT",
  },
  {
    0x00: "MACON1",
    0x02: "MACON3",
    0x03: "MACON4",
    0x04: "MABBIPG",
    0x06: "MAIPGL",
    0x07: "MAIPGH",
    0x08: "MACLCON1",
    0x09: "MACLCON2",
    0x0a: "MAMXFLL",
    0x0b: "MAMXFLH",
    0x12: "MICMD",
    0x14: "MIREGADR",
    0x16: "MIWRL",
    0x17: "MIWRH",
    0x18: "MIRDL",
    0x19: "MIRDH",
  },
  {
    0x00: "MAADR5",
    0x01: "MAADR6",
    0x02: "MAADR3",
    0x03: "MAADR4",
    0x04: "MAADR1",
    0x05: "MAADR2",
    0x06: "EBSTSD",
    0x07: "EBSTCON",
    0x08: "EBSTCSL",
    0x09: "EBSTCSH",
    0x0a: "MISTAT",
    0x12: "EREVID",
    0x15: "ECOCON",
    0x17: "EFLOCON",
    0x18: "EPAUSL",
    0x19: "EPAUSH",
  },
]

/**
 * The ENC28J60's SPI instruction set (DS39662E §4.2, Table 4-1): a 3-bit opcode and a 5-bit
 * argument. Register names depend on the bank ECON1.BSEL selects, which the decoder follows from
 * the writes and bit sets it sees; a MAC or MII register reads back after a dummy byte (§4.2.1).
 */
class Enc28j60 implements Stack {
  private bank = 0

  clone() {
    const c = new Enc28j60()
    c.bank = this.bank
    return c
  }

  private name(a: number): string {
    return ENC_COMMON[a] ?? ENC_BANKS[this.bank][a] ?? `bank ${this.bank} ${hex2(a)}`
  }

  describe(p: Packet): Meaning | null {
    if (!p.data.length) return null
    const device = "ENC28J60"
    const op = p.data[0] >> 5
    const a = p.data[0] & 0x1f
    const arg = p.data[1]
    const inn = p.dataIn ?? []
    if (p.data[0] === 0xff) return { device, text: "System reset" }
    if (p.data[0] === 0x3a) return { device, text: `Read buffer ${p.data.length - 1} B${inn.length > 1 ? `: ${preview(inn.slice(1))}` : ""}` }
    if (p.data[0] === 0x7a) return { device, text: `Write buffer ${p.data.length - 1} B${p.data.length > 1 ? `: ${preview(p.data.slice(1))}` : ""}` }
    const name = this.name(a)
    if (op === 0) {
      // MAC and MII registers (banks 2 and 3 below 0x1B, but not the E-registers of bank 3) send a dummy byte first.
      const macMii = (this.bank === 2 && a < 0x1a) || (this.bank === 3 && (a <= 0x05 || a === 0x0a))
      const v = inn[macMii ? 2 : 1]
      return { device, text: `read ${name}${v === undefined ? "" : ` = ${hex2(v)}`}` }
    }
    if (arg === undefined) return { device, text: `${["read", "read buffer", "write", "write buffer", "set bits", "clear bits", "?", "reset"][op]} ${name} …` }
    // ECON1.BSEL (bits 1:0) picks the bank: follow it.
    if (a === 0x1f) {
      if (op === 2) this.bank = arg & 3
      else if (op === 4) this.bank |= arg & 3
      else if (op === 5) this.bank &= ~arg & 3
    }
    const verb = op === 2 ? "write" : op === 4 ? "set bits" : op === 5 ? "clear bits" : `op ${op}`
    return { device, text: `${verb} ${name} ${hex2(arg)}${a === 0x1f ? ` (bank ${this.bank})` : ""}` }
  }
}

// --- W25Q serial flash (SPI) --------------------------------------------------------------------

/** One frame is one command (W25Q128JV §8.1.2): its code, an address of three bytes, empty bytes, data. */
class Flash25 implements Stack {
  clone() {
    return this
  }

  describe(p: Packet): Meaning | null {
    if (!p.data.length) return null
    const device = "W25Q"
    const [code] = p.data
    const known = w25qCommand(code)
    if (!known) return { device, text: `unknown command ${hex2(code)}`, tone: "error" }
    const { name, address, dummy } = known
    const data = 1 + (address ? 3 : 0) + dummy
    const where = address && p.data.length >= 4 ? ` @ 0x${((p.data[1] << 16) | (p.data[2] << 8) | p.data[3]).toString(16).toUpperCase().padStart(6, "0")}` : ""
    const bytes = (known.reads ? (p.dataIn ?? []) : p.data).slice(data)
    if (code === 0x05 && bytes.length) return { device, text: `${name}: ${bytes.at(-1)! & 1 ? "busy" : "ready"}${bytes.at(-1)! & 2 ? ", write enabled" : ""}`, tone: bytes.at(-1)! & 1 ? "note" : undefined }
    return { device, text: `${name}${where}${bytes.length ? `, ${bytes.length} B: ${preview(bytes)}` : ""}` }
  }
}

// --- routing -----------------------------------------------------------------------------------

function make(id: StackId): Stack | null {
  switch (id) {
    case "ssd1306":
      return new Ssd1306()
    case "eeprom":
      return new Eeprom(false)
    case "eeprom2":
      return new Eeprom(true)
    case "lcd":
      return new Lcd()
    case "ds18b20":
      return new Ds18b20()
    case "lis302dl":
    case "lis3dsh":
      return new Lis(id)
    case "enc28j60":
      return new Enc28j60()
    case "w25q":
      return new Flash25()
    default:
      return null
  }
}

const TONE_RANK: Record<MeaningTone, number> = { ok: 1, note: 2, error: 3 }

/** An I²C transaction's address cycles, each as a one-cycle row: what a device decoder reads. */
export function segmentPackets(p: Packet): Packet[] {
  if (!p.segments || p.segments.length < 2) return [p]
  return p.segments.map((s) => ({
    id: p.id,
    start: s.start,
    end: s.end,
    protocol: p.protocol,
    type: s.rw === "R" ? "Read" : s.rw === "W" ? "Write" : "Empty",
    addr: s.addr,
    data: s.data,
    flags: s.nack === -1 ? [{ text: "NACK addr", tone: "error" as const }] : [],
    frames: [],
    segments: [s],
  }))
}

/** The device an I²C address usually is, as the parts on the bench answer to them. */
export function deviceAt(addr: number): StackId | null {
  if (addr === 0x3c || addr === 0x3d) return "ssd1306"
  if (addr >= 0x50 && addr <= 0x57) return "eeprom"
  if ((addr >= 0x20 && addr <= 0x27) || (addr >= 0x38 && addr <= 0x3f)) return "lcd"
  return null
}

/**
 * Every device on the bus gets its own decoder (two EEPROMs keep two address counters). Auto, on
 * I²C, picks it by address; one 24C01–24C16 answers to eight addresses, its blocks, and they share
 * one counter. A device picked by hand reads every row of the bus.
 */
class Router {
  private readonly stacks = new Map<string, Stack>()
  readonly id: StackId
  readonly protocol: Exclude<Protocol, "none">
  /**
   * The device decoders whose parts are on the bus, when the bench knows (the Bus tab does): Auto
   * reads an address only with a decoder of a part that is there. With no EEPROM on the wires,
   * 0x50 refused is nobody answering, not a 24Cxx busy in its write cycle.
   */
  readonly present: ReadonlySet<StackId> | null
  constructor(protocol: Exclude<Protocol, "none">, id: StackId, present: ReadonlySet<StackId> | null = null) {
    this.protocol = protocol
    this.id = id
    this.present = present
  }

  clone(): Router {
    const r = new Router(this.protocol, this.id, this.present)
    for (const [k, s] of this.stacks) r.stacks.set(k, s.clone())
    return r
  }

  describe(p: Packet): Meaning | null {
    if (this.id === "off") return null
    if (p.segments && p.segments.length > 1) return this.describeCycles(p)
    return this.describeOne(p)
  }

  /**
   * A transaction of several address cycles (a register read: the pointer written, then read): each
   * cycle goes to its device as a row of its own, in order, so a decoder's state (the EEPROM's
   * address counter) carries from one to the next. The row says what the last read said (else the
   * last cycle), in the worst tone of them all.
   */
  private describeCycles(p: Packet): Meaning | null {
    let read: Meaning | null = null
    let last: Meaning | null = null
    let tone: MeaningTone | undefined
    for (const c of segmentPackets(p)) {
      const m = this.describeOne(c)
      if (!m) continue
      last = m
      if (c.type === "Read") read = m
      if (m.tone && TONE_RANK[m.tone] > (tone ? TONE_RANK[tone] : 0)) tone = m.tone
    }
    const said = read ?? last
    return said && { ...said, ...(tone ? { tone } : {}) }
  }

  private describeOne(p: Packet): Meaning | null {
    let kind: StackId | null = this.id
    let key = "bus"
    if (this.id === "auto" || this.id === "auto-eeprom2") {
      if (this.protocol === "onewire") kind = "ds18b20"
      else if (this.protocol === "i2c" && p.addr !== undefined) {
        kind = deviceAt(p.addr)
        if (kind && this.present && !this.present.has(kind)) kind = null
        // The address does not tell a 24C02 from a 24C256; the part on the bench does (the Bus tab knows it).
        if (kind === "eeprom" && this.id === "auto-eeprom2") kind = "eeprom2"
        key = kind === "eeprom" ? "eeprom" : `${kind}@${p.addr}`
      } else kind = null
    }
    if (!kind) return null
    let s = this.stacks.get(key)
    if (!s) {
      const made = make(kind)
      if (!made) return null
      this.stacks.set(key, (s = made))
    }
    return s.describe(p)
  }
}

/**
 * The meanings of a frame log's rows, kept up to date like the terminal: closed rows are read
 * once, in order, and their meaning kept by row id; the open rows are read on a copy of the
 * decoders' state at every build (they may still change). A new log, or another device picked,
 * reads afresh.
 */
export class MeaningLog {
  private router: Router | null = null
  private presentKey = ""
  private generation = -1
  private consumed = 0
  private readonly done = new Map<number, Meaning | null>()

  /** `present`: the device decoders whose parts are on the bus (see `Router.present`); absent, any address is read. */
  view(log: FrameLog, protocol: Exclude<Protocol, "none">, id: StackId, present?: readonly StackId[]): (p: Packet) => Meaning | null {
    const key = present ? [...present].sort().join(",") : "*"
    if (!this.router || this.router.id !== id || this.router.protocol !== protocol || this.presentKey !== key || this.generation !== log.generation || log.closedTotal < this.consumed) {
      this.router = new Router(protocol, id, present ? new Set(present) : null)
      this.presentKey = key
      this.generation = log.generation
      this.consumed = 0
      this.done.clear()
    }
    const closed = log.closedPackets
    const fresh = log.closedTotal - this.consumed
    for (const p of closed.slice(Math.max(0, closed.length - fresh))) this.done.set(p.id, this.router.describe(p))
    this.consumed = log.closedTotal
    // Rows dropped off the front of the log take their meaning with them.
    if (this.done.size > closed.length * 1.1 + 64) {
      const keep = new Set(closed.map((p) => p.id))
      for (const k of this.done.keys()) if (!keep.has(k)) this.done.delete(k)
    }
    const tail = this.router.clone()
    const open = new Map(log.openPackets.map((p) => [p.id, tail.describe(p)]))
    const done = this.done
    return (p) => (open.has(p.id) ? open.get(p.id)! : (done.get(p.id) ?? null))
  }
}

/** The meanings of rows read in order, from scratch: for tests and one-off exports. */
export function describeAll(protocol: Exclude<Protocol, "none">, id: StackId, packets: readonly Packet[]): (Meaning | null)[] {
  const r = new Router(protocol, id)
  return packets.map((p) => r.describe(p))
}
