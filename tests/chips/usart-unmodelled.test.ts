import { describe, expect, it } from "vitest"
import { STM32F429ZI, STM32F446RE, STM32F746IG, STM32F767ZI, type ChipProfile } from "@/mcu/chip"
import { Stm32 } from "@/mcu/stm32f429"

const RCC_APB1ENR = 0x40023840
const USART3 = 0x40004800
const USART3EN = 1 << 18
type Register = "CR1" | "CR2" | "CR3" | "RQR"
const OFFSETS: Record<string, Partial<Record<Register, number>>> = {
  [STM32F446RE.name]: { CR1: 0x0c, CR2: 0x10, CR3: 0x14 },
  [STM32F429ZI.name]: { CR1: 0x0c, CR2: 0x10, CR3: 0x14 },
  [STM32F767ZI.name]: { CR1: 0x00, CR2: 0x04, CR3: 0x08, RQR: 0x18 },
  [STM32F746IG.name]: { CR1: 0x00, CR2: 0x04, CR3: 0x08, RQR: 0x18 },
}
const SHARED_MODES: [Register, number, string][] = [
  ["CR2", 1 << 11, "USART3 synchronous mode (CK)"],
  ["CR2", 1 << 14, "USART3 LIN mode"],
  ["CR3", 1 << 1, "USART3 IrDA mode"],
  // CR3 bit 3, HDSEL, is modelled: usart-half-duplex.test.ts.
  ["CR3", 1 << 5, "USART3 smartcard mode"],
  ["CR3", 1 << 8, "USART3 RTS flow control"],
  ["CR3", 1 << 9, "USART3 CTS flow control"],
]
const F4_MODES: [Register, number, string][] = [
  ...SHARED_MODES,
  ["CR1", 1 << 0, "USART3 break character (SBK)"],
  ["CR1", 1 << 1, "USART3 mute mode (RWU)"],
]
const F7_MODES: [Register, number, string][] = [
  ...SHARED_MODES,
  ["CR1", 1 << 13, "USART3 mute mode (MME)"],
  ["CR2", 1 << 15, "USART3 TX/RX pin swap (SWAP)"],
  ["CR2", 1 << 20, "USART3 auto baud rate detection (ABREN)"],
  ["CR2", 1 << 23, "USART3 receiver timeout (RTOEN)"],
  ["CR3", 1 << 14, "USART3 RS-485 driver enable (DEM)"],
  ["RQR", 1 << 1, "USART3 break character (SBKRQ)"],
]
const F4_MODELLED: [Register, number][] = [
  ["CR1", (1 << 2) | (1 << 3) | (1 << 4) | (1 << 5) | (1 << 6) | (1 << 7) | (1 << 8) | (1 << 9) | (1 << 10) | (1 << 12) | (1 << 13) | (1 << 15)],
  ["CR2", 3 << 12],
  ["CR3", (1 << 0) | (1 << 6) | (1 << 7) | (1 << 11)],
]
const F7_MODELLED: [Register, number][] = [
  ["CR1", (1 << 0) | (1 << 2) | (1 << 3) | (1 << 4) | (1 << 5) | (1 << 6) | (1 << 7) | (1 << 8) | (1 << 10) | (1 << 12) | (1 << 14) | (1 << 15) | (1 << 28)],
  ["CR2", (3 << 12) | (1 << 16) | (1 << 17) | (1 << 18) | (1 << 19) | (0x0a << 24)],
  ["CR3", (1 << 0) | (1 << 6) | (1 << 7) | (1 << 11) | (1 << 12) | (1 << 13)],
  ["RQR", 1 << 3],
]

function serial(chip: ChipProfile, base = USART3, gate = USART3EN) {
  const mcu = new Stm32(chip)
  mcu.bus.write(RCC_APB1ENR, gate, 4)
  const address = (register: Register) => base + OFFSETS[chip.name][register]!
  return {
    write: (register: Register, value: number) => mcu.bus.write(address(register), value, 4),
    read: (register: Register) => mcu.bus.read(address(register), 4) >>> 0,
    reported: () => mcu.unmodelled.summary().map((s) => s.block),
  }
}

function reported(chip: ChipProfile, register: Register, bits: number) {
  const u = serial(chip)
  u.write(register, bits)
  return u.reported()
}

describe("USART modes the model lacks", () => {
  const CHIPS: { chip: ChipProfile; modes: typeof F7_MODES; modelled: typeof F7_MODELLED }[] = [
    { chip: STM32F429ZI, modes: F4_MODES, modelled: F4_MODELLED },
    { chip: STM32F746IG, modes: F7_MODES, modelled: F7_MODELLED },
    { chip: STM32F767ZI, modes: [["CR1", 1 << 1, "USART3 wake-up from Stop (UESM)"]], modelled: [["CR3", 0xf00000]] },
  ]

  it("are reported one by one, and the modelled ones are not (RM0410 pp. 1272–1273, 1279, 1283–1284)", () => {
    for (const { chip, modes, modelled } of CHIPS) {
      for (const [register, bit, what] of modes) expect.soft(reported(chip, register, bit), `${chip.name} ${register}`).toEqual([what])
      for (const [register, bits] of modelled) expect.soft(reported(chip, register, bits), `${chip.name} ${register}, the modelled bits`).toEqual([])
    }
  })

  it("include MSB first with parity, whose bit the reference manual does not place", () => {
    const u = serial(STM32F746IG)
    u.write("CR2", 1 << 19)
    expect(u.reported(), "MSB first alone is modelled").toEqual([])
    u.write("CR1", 1 << 10)
    expect(u.reported()).toEqual(["USART3 MSB first with parity"])
  })

  it.each([
    { chip: STM32F746IG, port: "USART3", cr1: 0x1ffffffd, cr2: 0xffffff70, cr3: 0x000effff },
    { chip: STM32F767ZI, port: "USART3", cr1: 0x1fffffff, cr2: 0xffffff70, cr3: 0x00feffff },
    { chip: STM32F446RE, port: "USART3", cr1: 0xbfff, cr2: 0x7f6f, cr3: 0x0fff },
    { chip: STM32F446RE, port: "UART4", base: 0x40004c00, gate: 1 << 19, cr1: 0xbfff, cr2: 0x706f, cr3: 0x0fcf },
    { chip: STM32F446RE, port: "UART5", base: 0x40005000, gate: 1 << 20, cr1: 0xbfff, cr2: 0x706f, cr3: 0x0fcf },
  ])("keep reserved bits at zero on $chip.name $port (RM0385 pp. 1055–1059, RM0410 pp. 1279–1284, RM0390 pp. 59, 146–147, 817–822)", ({ chip, base, gate, cr1, cr2, cr3 }) => {
    const u = serial(chip, base, gate)
    for (const [register, readBack] of [["CR1", cr1], ["CR2", cr2], ["CR3", cr3]] as const) {
      u.write(register, 0xffffffff)
      expect.soft(u.read(register).toString(16), register).toBe(readBack.toString(16))
      u.write(register, 0)
    }
    u.write("CR3", 3 << 20)
    u.write("CR1", 1)
    u.write("CR3", 0)
    expect.soft(u.read("CR3"), "WUS is writable only with UE clear").toBe(cr3 & (3 << 20))
  })
})
