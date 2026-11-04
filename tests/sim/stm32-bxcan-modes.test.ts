/**
 * bxCAN operating modes (RM0090 §32.4, §32.5.2): the INRQ/INAK and SLEEP/SLAK handshake HAL_CAN_Init
 * and HAL_CAN_Start wait on, and the rule that leaving initialization needs 11 recessive bits on
 * CANRX — met by a high CANRX pad, or in loopback where the pin is disregarded.
 */
import { describe, expect, it } from "vitest"
import { STM32F407VG, STM32F411CE, STM32F429ZI, STM32F746IG, type ChipProfile } from "@/mcu/chip"
import { Stm32 } from "@/mcu/stm32f429"

const RCC_AHB1ENR = 0x40023830
const RCC_APB1ENR = 0x40023840
const GPIOA = 0x40020000
const CAN1 = 0x40006400
const MCR = CAN1 + 0x00
const MSR = CAN1 + 0x04
const TSR = CAN1 + 0x08
const BTR = CAN1 + 0x1c
const TI0R = CAN1 + 0x180
const FMR = CAN1 + 0x200
const INAK = 1 << 0
const SLAK = 1 << 1
const LBKM = 1 << 30

function soc(chip: ChipProfile, clocked = true) {
  const mcu = new Stm32(chip)
  const w = (a: number, v: number) => mcu.bus.write(a, v >>> 0, 4)
  const r = (a: number) => mcu.bus.read(a, 4) >>> 0
  w(RCC_AHB1ENR, r(RCC_AHB1ENR) | 1)
  if (clocked) w(RCC_APB1ENR, r(RCC_APB1ENR) | (1 << 25))
  /** PA11 as CAN1_RX (AF9) with the given pull: 1 up, 2 down. */
  const rxPad = (pull: 1 | 2) => {
    w(GPIOA + 0x00, (r(GPIOA) & ~(3 << 22)) | (2 << 22))
    w(GPIOA + 0x0c, (r(GPIOA + 0x0c) & ~(3 << 22)) | (pull << 22))
    w(GPIOA + 0x24, (r(GPIOA + 0x24) & ~(0xf << 12)) | (9 << 12))
  }
  return { mcu, w, r, rxPad }
}

describe.each([STM32F407VG, STM32F429ZI, STM32F746IG])("bxCAN modes, $id", (chip) => {
  it("wakes up asleep, enters initialization on INRQ, and reads its reset values", () => {
    const { w, r } = soc(chip)
    expect.soft(r(MSR) & 3, "SLAK after reset").toBe(SLAK)
    expect.soft(r(BTR).toString(16), "BTR reset").toBe("1230000")
    expect.soft(r(TSR) >>> 26, "three empty mailboxes").toBe(7)
    expect.soft(r(FMR).toString(16), "FMR reset").toBe("2a1c0e01")
    w(MCR, (r(MCR) & ~2) | 1)
    expect.soft(r(MSR) & 3, "INAK, SLAK cleared").toBe(INAK)
  })

  it("stays in initialization with nothing on CANRX, the way HAL_CAN_Start times out without a transceiver", () => {
    const { w, r } = soc(chip)
    w(MCR, 1)
    w(MCR, 0)
    expect(r(MSR) & INAK).toBe(INAK)
  })

  it("stays in initialization while CANRX is held dominant", () => {
    const { w, r, rxPad } = soc(chip)
    rxPad(2)
    w(MCR, 1)
    w(MCR, 0)
    expect(r(MSR) & INAK).toBe(INAK)
  })

  it("goes to normal mode once CANRX idles recessive", () => {
    const { w, r, rxPad } = soc(chip)
    rxPad(1)
    w(MCR, 1)
    w(MCR, 0)
    expect(r(MSR) & 3).toBe(0)
  })

  it("goes to normal mode in loopback whatever the pin does", () => {
    const { w, r } = soc(chip)
    w(MCR, 1)
    w(BTR, LBKM | 0x001c0005)
    w(MCR, 0)
    expect(r(MSR) & 3).toBe(0)
  })

  it("reports a transmit request as unmodelled and keeps the mailbox", () => {
    const { mcu, w, r } = soc(chip)
    w(TI0R, (0x123 << 21) | 1)
    expect.soft(r(TSR) & (1 << 26), "TME0 cleared").toBe(0)
    expect.soft([...mcu.unmodelled.features.keys()]).toContain("CAN1 frame transmission")
  })

  it("ignores the bus while its APB1 clock is off", () => {
    const { w, r } = soc(chip, false)
    w(MCR, 1)
    expect(r(MSR)).toBe(0)
  })
})

it("the F411 has no bxCAN", () => {
  const mcu = new Stm32(STM32F411CE)
  expect(mcu.can).toHaveLength(0)
})
