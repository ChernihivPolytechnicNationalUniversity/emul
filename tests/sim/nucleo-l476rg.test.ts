import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { STM32L476RG } from "@/mcu/chip"
import { Stm32 } from "@/mcu/stm32f429"
import { readProjectFile } from "@/project/project-store"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { EYE_SETTLED } from "../lib/eye"
import { FIRMWARE } from "../lib/firmware"

async function lab(name: "blink" | "button" | "d6" | "analog" | "serial" | "buses") {
  const dir = join(FIRMWARE, "nucleo-l476rg")
  const file = new Blob([new Uint8Array(readFileSync(join(dir, name + ".emul")))])
  const { doc } = (await readProjectFile(file))!
  const board = doc.objects[0]
  const firmware = name + ".elf"
  const firmwareData = readFileSync(join(dir, firmware)).toString("base64")
  expect(board.def).toBe("nucleo-l476rg")
  expect(board.props?.firmwareData === firmwareData).toBe(true)
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  let time = 0
  loop.advance(time)
  const run = (ms: number) => {
    for (let i = 0; i < ms; i += 5) loop.advance(time += 5)
  }
  const snapshot = () => loop.snapshot()!
  const status = () => snapshot().mcus[board.id]!
  const led = () => snapshot().parts[partKey(board.id, "LD2")]?.on
  const externalLed = () => snapshot().parts[partKey("LED1", "LED")]?.on
  const volts = (pin: string) => snapshot().pinVoltage[pinKey(board.id, pin)]!
  const settle = () => run(EYE_SETTLED * 1000 + 10)
  const change = (id: string, pressed: boolean) => {
    doc.parts[partKey(board.id, id)] = id === "USB" || id === "JP5" || id === "JP6" ? { on: pressed } : { pressed }
    loop.setParts(doc.parts)
    settle()
  }
  settle()
  const turnPot = (pos: number) => {
    const pot = doc.objects.find((o) => o.def === "potentiometer")!
    pot.props = { ...pot.props, pos: String(pos) }
    loop.setDoc(doc)
    run(350)
  }
  const send = (text: string) => loop.sendSerial("TERM1", text)
  return { run, status, led, externalLed, volts, change, snapshot, turnPot, send }
}

describe("Nucleo-L476RG with stm32l4xx-hal 0.7.1", () => {
  it("blinks LD2 every second with SysTick and drives both PA5 sockets", async () => {
    const b = await lab("blink")
    expect(b.status().halted).toBeFalsy()
    expect(b.status().sysclk).toBe(4e6)
    expect(b.status().clock.source).toBe("MSI")
    expect(b.led()).toBe(true)
    expect(b.volts("CN5-6")).toBeGreaterThan(3)
    expect(b.volts("CN10-11")).toBeCloseTo(b.volts("CN5-6"))
    b.run(450 - EYE_SETTLED * 1000)
    expect(b.led()).toBe(true)
    b.run(60 + EYE_SETTLED * 1000)
    expect(b.led()).toBe(false)
    expect(b.volts("CN5-6")).toBeLessThan(0.1)
    b.run(500)
    expect(b.led()).toBe(true)
  })

  it("blinks an external LED on D6 (PB10) while LD2 stays off", async () => {
    const b = await lab("d6")
    const check = (on: boolean) => {
      expect(b.status().halted).toBeFalsy()
      expect(b.externalLed()).toBe(on)
      expect(b.led()).toBe(false)
      if (on) expect(b.volts("CN9-7")).toBeGreaterThan(3)
      else expect(b.volts("CN9-7")).toBeLessThan(0.1)
      expect(b.volts("CN10-25")).toBeCloseTo(b.volts("CN9-7"))
    }
    check(true)
    b.run(500)
    check(false)
    b.run(500)
    check(true)
  })

  it("converts A0 and VREFINT with ADC1 + DMA1 and reports over USART2", async () => {
    const b = await lab("analog")
    const terminal = () => b.snapshot().terminals.TERM1
    expect(b.status().halted).toBeFalsy()
    expect(terminal().text).toMatch(/A0=286[0-9]  VREFINT=150[0-9]  D6=(69|70)%/)
    expect(b.volts("CN8-1")).toBeCloseTo(2.31, 1)
    expect(b.volts("CN8-3")).toBeCloseTo(b.volts("CN8-1"), 1)
    expect(b.externalLed()).toBe(true)
    b.turnPot(1)
    expect(terminal().text).toContain("A0=0  VREFINT=1502  D6=0%")
    expect(b.volts("CN8-3")).toBeLessThan(0.05)
    expect(b.externalLed()).toBe(false)
    expect(terminal().framingErrors).toBe(0)
  })

  it("echoes through ST-LINK and wraps the USART2 circular RX DMA buffer", async () => {
    const b = await lab("serial")
    const terminal = () => b.snapshot().terminals.TERM1
    expect(terminal().text).toContain("USART2 ready")
    const message = "rust on the nucleo-64. ".repeat(4)
    b.send(message)
    b.run(150)
    expect(terminal().text).toContain(message.toUpperCase())
    expect(terminal().framingErrors).toBe(0)
    expect(b.status().halted).toBeFalsy()
  })

  it("reads the 24C02 via I2C1 and receives the same byte through a D11–D12 SPI1 loopback", async () => {
    const b = await lab("buses")
    expect(b.status().halted).toBeFalsy()
    expect(b.snapshot().terminals.TERM1.text).toContain("I2C1 read A5. SPI1 received A5.")
  })

  it("runs at 80 MHz and follows the active-low B1 on PC13", async () => {
    const b = await lab("button")
    expect(b.status().sysclk).toBe(80e6)
    expect(b.status().clock).toMatchObject({ source: "PLL", pllSource: "HSI" })
    expect(b.volts("CN7-23")).toBeGreaterThan(3)
    expect(b.led()).toBe(false)
    b.change("B1", true)
    expect(b.volts("CN7-23")).toBeLessThan(0.1)
    expect(b.led()).toBe(true)
    b.change("B1", false)
    expect(b.led()).toBe(false)
    expect(b.status().halted).toBeFalsy()
  })

  it("separates USB, the 3.3 V rail and MCU power through JP5 and JP6", async () => {
    const b = await lab("blink")
    b.change("JP6", false)
    expect(b.status().powered).toBe(false)
    expect(b.volts("CN6-4")).toBeGreaterThan(3)
    b.change("JP6", true)
    expect(b.led()).toBe(true)
    b.change("JP5", false)
    expect(b.volts("CN10-8")).toBeGreaterThan(4.9)
    expect(b.status().powered).toBe(false)
    b.change("JP5", true)
    expect(b.led()).toBe(true)
  })

  it("holds the core in reset on B2 and powers down on USB disconnect", async () => {
    const b = await lab("blink")
    b.change("RESET", true)
    expect(b.volts("CN6-3")).toBeLessThan(0.1)
    expect(b.led()).toBe(false)
    b.change("RESET", false)
    expect(b.led()).toBe(true)
    b.change("USB", false)
    expect(b.status().powered).toBe(false)
    b.change("USB", true)
    expect(b.led()).toBe(true)
  })
})

describe("STM32L476RG register map", () => {
  it("keeps SRAM2 separate and has no F4 GPIO alias", () => {
    const m = new Stm32(STM32L476RG)
    expect(m.bus.memoryAt(0x20017fff)?.kind).toBe("ram")
    expect(m.bus.memoryAt(0x20018000)).toBeFalsy()
    expect(m.bus.memoryAt(0x10007fff)?.kind).toBe("ram")
    expect(m.bus.read(0x1fff75e0, 2)).toBe(1024)
    expect(m.bus.peripherals.find((p) => p.base === 0x40020000)?.name).toBe("DMA1")
  })

  it("uses MSI ranges and the L4 bus prescalers, and cannot switch to an absent HSE", () => {
    const m = new Stm32(STM32L476RG)
    m.rcc.hse = null
    m.bus.write32(0x40021000, 0x99 | (1 << 16)) // MSI range 9, MSIRGSEL, MSION, HSEON
    m.bus.write32(0x40021008, (5 << 11) | (4 << 8) | (8 << 4) | 2)
    expect(m.clocks).toMatchObject({ source: "MSI", sysclk: 24e6, hclk: 12e6, pclk1: 6e6, pclk2: 3e6 })
    expect(m.bus.read32(0x40021000) & (1 << 17)).toBe(0)
    expect(m.bus.read32(0x40021008) & 12).toBe(0)
  })

  it("routes a falling edge on PC13 through SYSCFG to EXTI13", () => {
    const m = new Stm32(STM32L476RG)
    m.bus.write32(0x4002104c, 4)
    m.bus.write32(0x48000800, ~(3 << 26))
    m.bus.write32(0x40021060, 1)
    m.bus.write32(0x40010014, 2 << 4)
    m.bus.write32(0x40010400, 1 << 13)
    m.bus.write32(0x4001040c, 1 << 13)
    m.gpio[2].setInput(13, true)
    expect(m.bus.read32(0x40010414)).toBe(0)
    m.gpio[2].setInput(13, false)
    expect(m.bus.read32(0x40010414)).toBe(1 << 13)
    m.bus.write32(0x40010414, 1 << 13)
    expect(m.bus.read32(0x40010414)).toBe(0)
  })

  it("gates GPIO writes and resets the analog modes via AHB2", () => {
    const m = new Stm32(STM32L476RG)
    const write = (a: number, v: number) => m.bus.write(a, v, 4)
    const pa = 0x48000000
    write(pa, 0)
    write(0x4002104c, 1)
    expect(m.bus.read(pa, 4)).toBe(0xabffffff)
    write(pa, 1 << 10)
    write(pa + 0x18, 1 << 5)
    expect(m.gpio[0].driveOf(5)).toBe("high")
    write(pa + 0x28, 1 << 5)
    expect(m.gpio[0].driveOf(5)).toBe("low")
    write(0x4002102c, 1)
    write(pa, 0)
    write(0x4002102c, 0)
    expect(m.gpio[0].driveOf(5)).toBeNull()
    expect(m.gpio[0].mode(5)).toBe(3)
  })
})
