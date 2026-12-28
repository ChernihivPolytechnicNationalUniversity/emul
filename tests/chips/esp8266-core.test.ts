import { describe, expect, it } from "vitest"
import { ESP8266EX, ESP8266EX_1MB } from "@/mcu/esp8266/chip"
import { SR } from "@/mcu/esp8266/cpu"
import { Esp8266 } from "@/mcu/esp8266/mcu"
import { createRom, ROM } from "@/mcu/esp8266/rom"
import { ROM_ADDRESSES } from "@/mcu/esp8266/rom-addresses"
import { APB_HZ } from "@/mcu/esp8266/soc"
import { Esp8266Core } from "@/sim/esp8266-core"

/** EXCCAUSE of the Xtensa ISA Reference Manual: InstructionFetchError, LoadStoreAlignment, LoadProhibited. */
const FETCH_ERROR = 2
const UNALIGNED = 9
const LOAD_PROHIBITED = 28

const FLASH = 0x40200000
const IRAM = 0x40100000
const ROM_PAGE = 0x4000
const NOP_N = [0x3d, 0xf0]
const RET_N = [0x0d, 0xf0]

function execute(m: Esp8266, pc: number) {
  const c = m.cpu
  c.reset()
  c.pc = pc
  c.a[0] = 0x40000000
  c.a[3] = FLASH
  c.attention = false
  c.runTo(c.cycles + 10, ROM_PAGE)
  return [c.pc, c.readSr(SR.EXCCAUSE), c.readSr(SR.EXCVADDR)]
}

describe("LX106 memory and clock", () => {
  it.each([ESP8266EX_1MB, ESP8266EX])("maps one MiB of $id flash while leaving the rest on SPI", (chip) => {
    const m = new Esp8266(chip.flash)
    m.flash.set(NOP_N, 0xffffe)
    expect.soft(m.fetch(FLASH + 0xffffe)).toBe(0xf03d)
    expect.soft(() => m.fetch(FLASH + 0x100000)).toThrow(expect.objectContaining({ cause: FETCH_ERROR }))
    expect.soft(() => m.read(FLASH + 0x100000, 4)).toThrow(expect.objectContaining({ cause: LOAD_PROHIBITED }))
    expect.soft(m.flash.length).toBe(chip.flash.bytes)
    m.flash.set([1, 2, 3, 4], chip.flash.bytes - 4)
    expect.soft(m.readFlash(chip.flash.bytes - 4)).toBe(0x04030201)
  })

  it("disabling the cache blocks warm flash code and loads from IRAM until re-enabled", () => {
    const m = new Esp8266()
    const rom = createRom(m).byName
    m.flash.set([...NOP_N, ...RET_N])
    m.iram.set([0x28, 0x03, ...RET_N])
    for (let i = 0; i < 30; i++) {
      execute(m, FLASH)
      execute(m, IRAM)
    }
    expect(m.cpu.a[2]).toBe(m.read(FLASH, 4))
    rom.Cache_Read_Disable(m.cpu.a)
    expect.soft(() => m.read(FLASH, 4)).toThrow(expect.objectContaining({ cause: LOAD_PROHIBITED }))
    expect.soft(() => m.readByte(FLASH)).toThrow(expect.objectContaining({ cause: LOAD_PROHIBITED }))
    expect.soft(execute(m, FLASH)).toEqual([0x40000050, FETCH_ERROR, FLASH])
    expect.soft(execute(m, IRAM)).toEqual([0x40000050, LOAD_PROHIBITED, FLASH])
    expect.soft(m.readFlash(0)).toBe(0xf00df03d | 0)
    rom.Cache_Read_Enable(m.cpu.a)
    expect.soft(execute(m, FLASH)).toEqual([0x40000000, 0, 0])
    expect.soft(execute(m, IRAM)).toEqual([0x40000000, 0, 0])
    expect.soft(m.cpu.a[2]).toBe(m.read(FLASH, 4))
  })

  it.each([1, 30])("keeps unmapped code unmapped after %i visits to a matching low PC", (visits) => {
    const m = new Esp8266()
    const bad = FLASH + 0x800000
    m.flash.set([...NOP_N, ...RET_N])
    expect(execute(m, bad)).toEqual([0x40000050, FETCH_ERROR, bad])
    for (let i = 0; i < visits; i++) execute(m, FLASH)
    expect(execute(m, bad)).toEqual([0x40000050, FETCH_ERROR, bad])
  })

  it("faults on truncated instructions but accepts a complete final narrow instruction", () => {
    const m = new Esp8266()
    const end = IRAM + m.iram.length
    m.iram.set(NOP_N, m.iram.length - 2)
    expect(m.fetch(end - 2)).toBe(0xf03d)
    for (const [bytes, first] of [[1, 0x01], [2, 0x01], [1, 0x3d]]) {
      m.iram[m.iram.length - bytes] = first
      expect.soft(() => m.fetch(end - bytes), `${bytes} ${first}`).toThrow(expect.objectContaining({ cause: FETCH_ERROR, vaddr: end - bytes }))
    }
  })

  it("raises the alignment cause before dispatching peripheral loads and stores", () => {
    const m = new Esp8266()
    for (const addr of [0x3ffe8001, 0x60000001, 0x60000015]) {
      const fault = expect.objectContaining({ cause: UNALIGNED, vaddr: addr })
      expect.soft(() => m.read(addr, 4), `${addr}`).toThrow(fault)
      expect.soft(() => m.write(addr, 1, 4), `${addr}`).toThrow(fault)
    }
    expect(m.read(0x60000014, 4)).toBe(694)
  })

  it("rebases CCOUNT and its comparator across a wrap without losing cycles or an interrupt", () => {
    const m = new Esp8266()
    const c = m.cpu
    c.cycles = 5
    c.writeSr(SR.CCOMPARE0, 1)
    c.writeSr(SR.CCOUNT, -2)
    expect.soft(c.readSr(SR.CCOUNT)).toBe(-2)
    expect.soft(c.cycles).toBe(5)
    m.runUntil(8 / APB_HZ)
    expect.soft(c.readSr(SR.CCOUNT)).toBe(1)
    expect.soft(m.interrupts()).toBe(0)
    m.runUntil(9 / APB_HZ)
    expect.soft(m.interrupts()).toBe(1 << 6)
    c.writeSr(SR.CCOUNT, 100)
    expect.soft(m.interrupts()).toBe(1 << 6)
    c.writeSr(SR.CCOMPARE0, 102)
    expect.soft(m.interrupts()).toBe(0)
    m.runUntil(12 / APB_HZ)
    expect.soft(m.interrupts()).toBe(1 << 6)
  })
})

describe("ESP8266 peripheral routing and limitations", () => {
  it("returns no divisor on idle RX at the Arduino baud detection entry", () => {
    const core = new Esp8266Core(ESP8266EX)
    expect.soft(ROM_ADDRESSES.uart_baudrate_detect).toBe(0x40003924)
    const rom = createRom(core.mcu)
    const args = core.mcu.cpu.a
    args[3] = 1
    expect.soft(rom.byName.uart_baudrate_detect?.(args)).toBe(0)
    expect.soft(core.status().unmodelled.map((u) => u.block)).toContain("UART baud detection")
  })

  it("keeps SDK flash housekeeping and radio calibration out of the inspector", () => {
    const core = new Esp8266Core(ESP8266EX)
    const rom = createRom(core.mcu)
    const args = core.mcu.cpu.a
    args[3] = 0x3ffe8000
    core.mcu.write(args[3], -1, 4)
    expect(rom.byName.Wait_SPI_Idle(args)).toBe(0)
    expect(rom.byName.SPI_read_status(args)).toBe(0)
    expect(core.mcu.read(args[3], 4)).toBe(0)
    expect(rom.byName.SPI_write_enable(args)).toBe(0)
    rom.byName.rom_chip_v5_disable_cca(args)
    expect(rom.byAddress.get(ROM.phyStubs)!(args)).toBe(0)
    rom.byName.rom_chip_v5_enable_cca(args)
    expect(core.status().unmodelled).toEqual([])
  })

  it("reports GPIO wakeup, writes to flash status, quad mode and UART ROM initialisation", () => {
    const core = new Esp8266Core(ESP8266EX)
    const rom = createRom(core.mcu)
    for (const call of ["gpio_pin_wakeup_enable", "gpio_pin_wakeup_disable", "SPI_write_status", "Enable_QMode", "uartAttach", "Uart_Init"]) rom.byName[call](core.mcu.cpu.a)
    expect(Object.fromEntries(core.status().unmodelled.map(({ block, writes }) => [block, writes]))).toEqual({
      "GPIO wakeup": 2,
      "flash status": 1,
      "quad flash mode": 1,
      "UART ROM initialisation": 2,
    })
  })

  it.each([[0x100, 0x10], [0x200, 0x20]])("reports a slave start on I²S lane %i only in slave mode", (start, slave) => {
    const core = new Esp8266Core(ESP8266EX)
    core.mcu.writeAnalog("103.4.4", 0x80)
    core.mcu.write(0x60000e08, start, 4)
    expect(core.status().unmodelled).toEqual([])
    core.mcu.write(0x60000e08, start | slave, 4)
    expect(core.status().unmodelled.map((u) => u.block)).toContain("I²S slave mode")
  })

  it("drives UART0 TX on GPIO2 function 4 and distinguishes UART1 function 2", () => {
    const core = new Esp8266Core(ESP8266EX)
    const m = core.mcu
    const pad = { port: 0, pin: 2 }
    m.write(0x60000838, 0x100, 4)
    m.write(0x60000014, 80, 4)
    m.uarts[0].send(0x55)
    expect.soft(core.padDrive(pad)).toBe("low")
    expect.soft(core.sendingBaud(pad)).toBe(1e6)
    expect.soft(core.status().uarts?.[0].pads).toContainEqual(expect.objectContaining({ pad, routed: true, dir: "tx" }))
    m.runUntil(80 / APB_HZ + 1e-9)
    expect.soft(core.padDrive(pad)).toBe("high")
    m.write(0x60000838, 0x20, 4)
    expect.soft(core.sendingBaud(pad)).toBe(m.uarts[1].baud)
    m.uarts[1].send(0x00)
    expect.soft(core.padDrive(pad)).toBe("low")
    expect.soft(core.status().uarts?.[0].pads).not.toContainEqual(expect.objectContaining({ pad, dir: "tx" }))
    m.write(0x60000838, 0x100, 4)
    m.write(0x60000810, 0x100, 4)
    m.write(0x3ff00028, 4, 4)
    expect.soft(core.sendingBaud(pad)).toBeNull()
    const swapped = { port: 0, pin: 15 }
    expect.soft(core.sendingBaud(swapped)).toBe(1e6)
    expect.soft(core.padDrive(swapped)).toBe("high")
    m.runUntil(160 / APB_HZ + 1e-9)
    expect.soft(core.padDrive(swapped)).toBe("low")
  })

  it("reports inverted TX to the terminal and flags the unsupported terminal mode", () => {
    const core = new Esp8266Core(ESP8266EX)
    core.mcu.write(0x60000020, 0x40001c, 4)
    expect.soft(core.status().uarts?.[0].invert).toBe(true)
    expect.soft(core.status().unmodelled.map((u) => u.block)).toContain("UART0 inverted TX at the terminal")
    core.mcu.write(0x60000020, 0x1c, 4)
    expect(core.status().uarts?.[0].invert).toBe(false)
  })

  it.each([0, 0x10, 0x20, 0x30])("flags requested SPI CS timing bits %i on a routed transfer", (timing) => {
    const core = new Esp8266Core(ESP8266EX)
    const m = core.mcu
    m.write(0x6000080c, 0x20, 4)
    m.write(0x60000810, 0x20, 4)
    m.write(0x60000118, (1 << 18) | (39 << 12), 4)
    m.write(0x6000011c, (1 << 27) | timing, 4)
    m.write(0x60000120, 7 << 17, 4)
    m.write(0x60000100, 1 << 18, 4)
    expect.soft(m.spi1.expiry).toBe(40)
    m.runUntil(641 / APB_HZ)
    expect.soft(m.spi1.cs).toBe(true)
    expect.soft(core.status().unmodelled.map((u) => u.block)).toEqual(timing ? ["SPI CS setup/hold timing"] : [])
  })

  it.each([
    { bus: "SPI0", base: 0x60000200, clock: true, cs: true, disabled: false },
    { bus: "SPI1 without SCK", base: 0x60000100, clock: false, cs: true, disabled: false },
    { bus: "SPI1 without CS", base: 0x60000100, clock: true, cs: false, disabled: false },
    { bus: "SPI1 with CS disabled", base: 0x60000100, clock: true, cs: true, disabled: true },
  ])("ignores setup and hold on $bus", ({ base, clock, cs, disabled }) => {
    const core = new Esp8266Core(ESP8266EX)
    const m = core.mcu
    if (clock) m.write(0x6000080c, 0x20, 4)
    if (cs) m.write(0x60000810, 0x20, 4)
    if (disabled) m.write(base + 0x2c, 1, 4)
    m.write(base + 0x1c, (1 << 27) | 0x30, 4)
    m.write(base, 1 << 18, 4)
    expect(m.read(base, 4)).toBe(1 << 18)
    expect(core.status().unmodelled).toEqual([])
  })
})

describe("ESP8266 flash images", () => {
  const image = () => {
    const code = [0x06, 0xff, 0xff, 0x00]
    const app = [0xe9, 1, 2, 0x40, 0, 0, 0x10, 0x40, 0, 0, 0x10, 0x40, 4, 0, 0, 0, ...code]
    while (app.length % 16 !== 15) app.push(0)
    app.push(code.reduce((a, b) => a ^ b, 0xef))
    return new Uint8Array(app)
  }
  it("loads the segments and keeps the image in flash", () => {
    const m = new Esp8266()
    m.load(image().buffer, "app.bin")
    expect(m.firmware!.entry).toBe(0x40100000)
    expect(m.read(0x40100000, 4)).toBe(0x00ffff06)
    expect([...m.flash.slice(0, 4)]).toEqual([0xe9, 1, 2, 0x40])
  })
  it("refuses a damaged or foreign file", () => {
    const bad = image()
    bad[17] ^= 1
    expect(() => new Esp8266().load(bad.buffer, "app.bin")).toThrow("checksum")
    expect(() => new Esp8266().load(new Uint8Array(64).buffer, "app.bin")).toThrow("0xE9")
    expect(() => new Esp8266().load(image().slice(0, 18).buffer, "app.bin")).toThrow("cut short")
  })
})
