/**
 * The serial lines as the firmware set them up, read off the models for the PC's diagnosis: the
 * rate the clock tree really gives (not the nominal one), the frame, and which pads the line owns
 * now. An Uno at 16 MHz with U2X and UBRR = 16 sends 117 647 Bd (ATmega328P §20.3.1, Table 20-7:
 * +2.1 % against 115 200); a Nucleo-F429ZI's USART3 at BRR = 0x8B from the 16 MHz HSI is
 * 16 MHz / 139 (RM0090 §30.3.4) and is silent on PD8 until PD8 is switched to AF7.
 */
import { describe, expect, it } from "vitest"
import { createAtmega328p } from "@/mcu/avr/atmega328p"
import { Usart as AvrUsart } from "@/mcu/avr/periph/usart"
import { STM32F429ZI } from "@/mcu/chip"
import { Stm32 } from "@/mcu/stm32f429"

describe("ATmega328P USART0", () => {
  const UCSR0A = 0xc0
  const UCSR0B = 0xc1
  const UCSR0C = 0xc2
  const UBRR0L = 0xc4
  const UBRR0H = 0xc5
  function part() {
    const m = createAtmega328p()
    m.fuses = { low: 0xff, high: 0xd9, extended: 0xfd, lock: 0xff }
    m.setClockFeed({ hz: 16e6, kind: "crystal" })
    m.cpu.flash.fill(0x0000)
    m.cpu.invalidate()
    m.firmware = { format: "bin", segments: [], entry: 0, symbols: [] }
    m.reset("power-on")
    const usart = m.peripherals.find((p): p is AvrUsart => p instanceof AvrUsart)!
    return { m, line: () => usart.lineFormat(16e6) }
  }

  it("is off until TXEN or RXEN takes the pins over", () => {
    const { line } = part()
    expect(line().enabled).toBe(false)
    expect(line().pads.map((p) => [p.dir, p.routed])).toEqual([
      ["tx", false],
      ["rx", false],
    ])
  })

  it("Serial.begin(115200) at 16 MHz: U2X, UBRR 16, 117 647 Bd actual, 8N1, PD1 and PD0 its own", () => {
    const { m, line } = part()
    m.poke(UBRR0H, 0)
    m.poke(UBRR0L, 16)
    m.poke(UCSR0A, 0x02)
    m.poke(UCSR0C, 0x06)
    m.poke(UCSR0B, 0x18)
    const l = line()
    expect(l.enabled).toBe(true)
    expect(l.baud).toBeCloseTo(16e6 / (8 * 17), 3)
    expect(Math.round(l.baud)).toBe(117647)
    expect([l.dataBits, l.parity, l.stopBits]).toEqual([8, "none", 1])
    expect(l.pads).toEqual([
      { pad: { port: 3, pin: 1 }, dir: "tx", routed: true, mode: "TXD" },
      { pad: { port: 3, pin: 0 }, dir: "rx", routed: true, mode: "RXD" },
    ])
  })

  it("Serial.begin(9600, SERIAL_7E2): 16× sampling, the frame from UCSR0C", () => {
    const { m, line } = part()
    m.poke(UBRR0L, 103)
    // UPM = 10 (even), USBS = 1, UCSZ = 010 (7 bits).
    m.poke(UCSR0C, (2 << 4) | 0x08 | (2 << 1))
    m.poke(UCSR0B, 0x08)
    const l = line()
    expect(Math.round(l.baud)).toBe(9615)
    expect([l.dataBits, l.parity, l.stopBits, l.tx, l.rx]).toEqual([7, "even", 2, true, false])
  })
})

describe("STM32F429 USART3 (the Nucleo-144's ST-LINK VCP)", () => {
  const USART3 = 0x40004800
  const GPIOD = 0x40020c00
  const RCC_AHB1ENR = 0x40023830
  function chip() {
    const mcu = new Stm32(STM32F429ZI)
    const w = (addr: number, value: number) => mcu.bus.write(addr, value >>> 0, 4)
    const line = () => mcu.uartLines().find((l) => l.name === "USART3")!
    return { mcu, w, line }
  }

  it("is off at reset, its pads plain inputs", () => {
    const { line } = chip()
    const l = line()
    expect(l.enabled).toBe(false)
    expect(l.baud).toBe(0)
    const pd8 = l.pads.find((p) => p.dir === "tx" && p.pad.port === 3 && p.pad.pin === 8)!
    expect(pd8).toEqual({ pad: { port: 3, pin: 8 }, dir: "tx", af: 7, routed: false, mode: "input" })
  })

  it("UE and TE with BRR 0x8B: 16 MHz / 139 Bd; PD8 is its pad only once switched to AF7", () => {
    const { w, line } = chip()
    w(USART3 + 0x08, 0x8b)
    w(USART3 + 0x0c, (1 << 13) | (1 << 3))
    let l = line()
    expect(l.enabled && l.tx && !l.rx).toBe(true)
    expect(l.baud).toBeCloseTo(16e6 / 139, 6)
    expect([l.dataBits, l.parity, l.stopBits]).toEqual([8, "none", 1])
    // The firmware forgot the GPIO: the USART sends, the pin does not.
    expect(l.pads.find((p) => p.pad.port === 3 && p.pad.pin === 8)?.routed).toBe(false)
    w(RCC_AHB1ENR, 1 << 3)
    w(GPIOD + 0x00, 2 << 16)
    w(GPIOD + 0x24, 7)
    l = line()
    expect(l.pads.find((p) => p.pad.port === 3 && p.pad.pin === 8)).toEqual({ pad: { port: 3, pin: 8 }, dir: "tx", af: 7, routed: true, mode: "AF7" })
  })

  it("reaches the status every host reports", async () => {
    const { statusOf } = await import("@/sim/core-host")
    const { mcu } = chip()
    expect(statusOf(mcu, "in-process").uarts?.map((l) => l.name)).toContain("USART3")
  })
})
