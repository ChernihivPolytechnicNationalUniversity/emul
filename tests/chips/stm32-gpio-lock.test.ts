import { describe, expect, it } from "vitest"
import { STM32F429ZI, STM32F446RE, STM32F746IG, STM32L476RG } from "@/mcu/chip"
import { Stm32 } from "@/mcu/stm32f429"

const F446 = { chip: STM32F446RE, gpioB: 0x40020400, clockEnable: 0x40023830, source: "RM0390 pp. 143, 179, 187–189" }
const PORTS = [
  { chip: STM32L476RG, gpioB: 0x48000400, clockEnable: 0x4002104c, source: "RM0351 Rev 11, p. 310" },
  { chip: STM32F429ZI, gpioB: 0x40020400, clockEnable: 0x40023830, source: "RM0090 Rev 22, pp. 276, 287" },
  F446,
  { chip: STM32F746IG, gpioB: 0x40020400, clockEnable: 0x40023830, source: "RM0385 Rev 9, pp. 206, 215" },
]
const LCKK = 1 << 16
const PB1 = 1 << 1
const PB9 = 1 << 9

const FROZEN: [name: string, offset: number, bitsOfPb1Pb9: number][] = [
  ["MODER", 0x00, 0x000c000c],
  ["OTYPER", 0x04, 0x00000202],
  ["OSPEEDR", 0x08, 0x000c000c],
  ["PUPDR", 0x0c, 0x000c000c],
  ["AFRL", 0x20, 0x000000f0],
  ["AFRH", 0x24, 0x000000f0],
]

describe("STM32 GPIO configuration lock", () => {
  const pins = PB1 | PB9
  const port = ({ chip, gpioB, clockEnable }: (typeof PORTS)[number]) => {
    const { bus } = new Stm32(chip)
    bus.write(clockEnable, 1 << 1, 4)
    return {
      read: (offset: number) => bus.read(gpioB + offset, 4) >>> 0,
      write: (offset: number, value: number) => bus.write(gpioB + offset, value >>> 0, 4),
      lock: (...values: number[]) => values.forEach((v) => bus.write(gpioB + 0x1c, v, 4)),
    }
  }

  it("freezes the chosen pins' six registers on 1, 0, 1 of LCKK and leaves the data path alone", () => {
    for (const row of PORTS) {
      const what = `${row.chip.name}, ${row.source}`
      const b = port(row)
      b.lock(LCKK | pins, pins, LCKK | pins)
      expect.soft(b.read(0x1c), `${what}: LCKR reads LCKK and the locked pins`).toBe(LCKK | pins)
      for (const [name, offset, frozen] of FROZEN) {
        const before = b.read(offset)
        b.write(offset, ~before)
        const implemented = name === "OTYPER" ? 0xffff : 0xffffffff
        expect.soft(b.read(offset), `${what}: ${name}, only the unlocked pins change`).toBe(((before & frozen) | (~before & implemented & ~frozen)) >>> 0)
      }
      b.write(0x14, pins)
      expect.soft(b.read(0x14), `${what}: ODR stays writable`).toBe(pins)
      b.lock(LCKK | 0xffff, 0xffff, LCKK | 0xffff)
      expect.soft(b.read(0x1c), `${what}: LCKR itself is locked until a reset`).toBe(LCKK | pins)
    }
  })

  it("locks nothing on a broken sequence (RM0390 pp. 179, 188–189)", () => {
    const unfinished = port(F446)
    unfinished.lock(LCKK | pins, pins, LCKK | pins, 0)
    unfinished.write(4, pins)
    expect.soft(unfinished.read(4), "fourth write instead of mandatory read").toBe(pins)
    const halves = new Stm32(F446.chip).bus
    halves.write(F446.clockEnable, 1 << 1, 4)
    halves.write(F446.gpioB + 0x1c, pins, 2)
    expect.soft(halves.read(F446.gpioB + 0x1c, 4), "a halfword write is refused").toBe(0)
    const broken: [what: string, writes: number[]][] = [
      ["LCKK written once", [LCKK | pins]],
      ["the middle write missing", [LCKK | pins, LCKK | pins]],
      ["the last write missing", [LCKK | pins, pins]],
      ["the pins changed on the way", [LCKK | pins, PB1, LCKK | pins]],
    ]
    for (const row of PORTS)
      for (const [what, writes] of broken) {
        const b = port(row)
        b.lock(...writes)
        expect.soft(b.read(0x1c) & LCKK, `${row.chip.name}, ${what}: LCKK`).toBe(0)
        b.write(0x04, pins)
        expect.soft(b.read(0x04), `${row.chip.name}, ${what}: OTYPER still writable`).toBe(pins)
      }
  })
})
