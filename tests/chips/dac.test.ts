/** The DAC's output levels, buffer and wave generators (RM0385 §16.3.8–16.3.9, DS10916 Table 74). */
import { describe, expect, it } from "vitest"
import { STM32F429ZI, STM32F446RE, STM32F746IG, STM32F767ZI } from "@/mcu/chip"
import { bareStm32 } from "../lib/bare-stm32"

const FULL = 4095
const LFSR_PRELOAD = 0xaaa
const DAC = { CR: 0x40007400, SWTRIGR: 0x40007404, DHR12R1: 0x40007408, DOR1: 0x4000742c }
const TIM6 = 0x40001000
const RCC_APB1ENR = 0x40023840
const TIM6EN = 1 << 4
const DS10916_TABLE_74 = { buffered: { lowest: 0.2, headroom: 0.2 }, offsetLsb: 12, midCode: 0x800 }

describe("STM32 DAC", () => {
  it("stops its buffered output short of the rails, inside DS10916 Table 74's swing", () => {
    const chip = bareStm32(STM32F746IG)
    chip.write(DAC.CR, 1)
    const at = (code: number) => {
      chip.write(DAC.DHR12R1, code)
      return chip.mcu.dac.volts(0)!
    }
    const vdda = chip.mcu.dac.vref
    expect(at(0), "code 0").toBeGreaterThan(0.02)
    expect(at(0), "code 0").toBeLessThanOrEqual(DS10916_TABLE_74.buffered.lowest)
    expect(at(FULL), "code 4095").toBeLessThan(vdda - 0.02)
    expect(at(FULL), "code 4095").toBeGreaterThanOrEqual(vdda - DS10916_TABLE_74.buffered.headroom)
    expect((at(DS10916_TABLE_74.midCode) / vdda) * FULL - DS10916_TABLE_74.midCode, "offset at mid-scale, LSB").toBeLessThanOrEqual(DS10916_TABLE_74.offsetLsb)
  })

  it("spans 0 to VREF+ with BOFF1 = 1, and reports the 15 kΩ it does not model", () => {
    const chip = bareStm32(STM32F746IG)
    chip.write(DAC.CR, 1 | 2)
    chip.write(DAC.DHR12R1, 0)
    expect(chip.mcu.dac.volts(0)).toBe(0)
    chip.write(DAC.DHR12R1, FULL)
    expect(chip.mcu.dac.volts(0)).toBeNear(chip.mcu.dac.vref, 1e-12)
    expect([...chip.mcu.unmodelled.features.keys()].join("\n")).toMatch(/DAC1 with its output buffer off/)
  })

  it.each([
    { profile: STM32F429ZI, low: 0, high: 3.3, vdda: 3.3, reference: 3.3, source: "ideal transfer" },
    { profile: STM32F446RE, low: 37 / 4096 * 3.32, high: 3.0 - 24 / 4096 * 3.32, vdda: 3.0, reference: 3.0, source: "github.com/uliano/brio docs/stm32f4/dac.md, RM0390 pp. 398–399" },
    { profile: STM32F767ZI, low: 0.2, high: 3.1, vdda: 3.3, reference: 3.3, source: "DS11532 p. 171" },
    { profile: STM32F767ZI, low: 0.2, high: 2.5, vdda: 3.3, reference: 2.5, source: "DS11532 p. 171" },
    { profile: STM32F767ZI, low: 0.2, high: 2.8, vdda: 3.0, reference: 2.9, source: "DS11532 p. 171" },
  ])("drives PA4 on $profile.name at VREF+ = $reference V ($source, RM0410 p. 486, RM0090 p. 436)", ({ profile, low, high, reference, vdda }) => {
    const chip = bareStm32(profile)
    chip.run(2e-3)
    chip.mcu.setSupply(3.3, vdda)
    chip.mcu.setReference(reference)
    chip.write(RCC_APB1ENR, 1 << 29)
    chip.write(DAC.CR, 1)
    for (const [code, volts] of [[0, low], [2048, reference / 2], [4095, high]]) {
      chip.write(DAC.DHR12R1, code)
      chip.run(1e-6)
      expect.soft(chip.mcu.padDrive({ port: 0, pin: 4 }), `PA4 at reset MODER, DAC1 code ${code}`).toBeNear(volts, 0.001)
    }
  })

  const NOISE_WAVE = (mamp: number) => 1 | (1 << 2) | (7 << 3) | (1 << 6) | (mamp << 8)
  const TRIANGLE_WAVE = (mamp: number, tsel: number) => 1 | (1 << 2) | (tsel << 3) | (2 << 6) | (mamp << 8)

  it("transfers both F446 holding registers on APB1 clocks (RM0390 pp. 397–410)", () => {
    const { mcu, write, read, set } = bareStm32(STM32F446RE)
    set(RCC_APB1ENR, 1 << 29)
    const outputs = () => [read(0x4000742c), read(0x40007430)]
    write(0x40007420, 0x0fff0123)
    expect.soft(outputs(), "DHR only").toEqual([0, 0])
    mcu.dac.tick(1)
    expect.soft(outputs(), "both DORs with EN clear").toEqual([0x123, 4095])
    write(DAC.CR, 0x02870287)
    write(DAC.CR, 0x0bbf0bbf)
    expect.soft(read(DAC.CR), "TSEL and MAMP frozen").toBe(0x02870287)
    expect.soft(mcu.dac.volts(1), "unbuffered, one LSB below VREF+").toBeNear(3.2991943359375, 1e-9)
    write(0x40007420, 0x00200010)
    mcu.dac.trigger("TIM6_TRGO")
    mcu.dac.tick(2)
    expect.soft(outputs(), "waiting for third clock").toEqual([0x123, 4095])
    mcu.dac.tick(1)
    expect.soft(outputs(), "dual triangle adds before increment").toEqual([16, 32])
    write(DAC.CR, 0)
    write(DAC.CR, 0x003d003d)
    write(0x40007420, 0x00400030)
    write(DAC.SWTRIGR, 3)
    expect.soft(outputs(), "software trigger pending").toEqual([16, 32])
    mcu.dac.tick(1)
    expect.soft(outputs(), "one clock for software").toEqual([48, 64])
  })

  it("runs its noise from 0xAAA through all 4095 non-zero LFSR states and back", () => {
    const chip = bareStm32(STM32F746IG)
    chip.write(DAC.DHR12R1, 0)
    chip.write(DAC.CR, NOISE_WAVE(11))
    const seen: number[] = []
    for (let i = 0; i <= 4095; i++) {
      chip.write(DAC.SWTRIGR, 1)
      seen.push(chip.read(DAC.DOR1))
    }
    expect(seen.slice(0, 2)).toEqual([LFSR_PRELOAD, 0xd55])
    expect(new Set(seen.slice(0, 4095)).size).toBe(4095)
    expect(seen[4095], "period 4095").toBe(LFSR_PRELOAD)
    expect(seen.includes(0), "the all-zero state never occurs").toBe(false)
    // x^12 + x^6 + x^4 + x + 1 (§16.3.8): the XOR of bits 0, 1, 4 and 6 shifts in at bit 11.
    const next = (x: number) => (x >> 1) | (((x ^ (x >> 1) ^ (x >> 4) ^ (x >> 6)) & 1) << 11)
    expect(seen.findIndex((x, i) => i > 0 && x !== next(seen[i - 1])), "the first step off the polynomial").toBe(-1)
  })

  it("adds noise with saturation on SWTRIG without consuming a DMA sample (RM0410 pp. 252, 490)", () => {
    const chip = bareStm32(STM32F767ZI)
    const stream = 0x40026088
    chip.set(0x40023830, 1 << 21)
    chip.set(RCC_APB1ENR, 1 << 29)
    chip.write(stream + 4, 1)
    chip.write(stream + 8, DAC.DHR12R1)
    chip.write(stream + 12, 0x20020000)
    chip.write(stream, (7 << 25) | (2 << 13) | (2 << 11) | (1 << 6) | 1)
    chip.write(DAC.DHR12R1, 2000)
    chip.write(DAC.CR, NOISE_WAVE(3) | (1 << 12))
    const low: number[] = []
    for (let i = 0; i < 64; i++) {
      chip.write(DAC.SWTRIGR, 1)
      low.push(chip.read(DAC.DOR1))
    }
    chip.run(10e-6)
    expect.soft(chip.read(stream + 4), "SWTRIG leaves NDTR alone").toBe(1)
    expect(Math.min(...low)).toBeGreaterThanOrEqual(2000)
    expect(Math.max(...low)).toBeLessThanOrEqual(2015)
    expect(new Set(low).size, "uses the masked range").toBeGreaterThan(8)
    chip.write(DAC.DHR12R1, 4090)
    for (let i = 0; i < 64; i++) {
      chip.write(DAC.SWTRIGR, 1)
      expect(chip.read(DAC.DOR1), `${i}`).toBeLessThanOrEqual(FULL)
    }
  })

  it("resets the LFSR to 0xAAA when WAVE1 is cleared", () => {
    const chip = bareStm32(STM32F746IG)
    chip.write(DAC.CR, NOISE_WAVE(11))
    for (let i = 0; i < 5; i++) chip.write(DAC.SWTRIGR, 1)
    chip.write(DAC.CR, 1 | (1 << 2) | (7 << 3))
    chip.write(DAC.CR, NOISE_WAVE(11))
    chip.write(DAC.SWTRIGR, 1)
    expect(chip.read(DAC.DOR1)).toBe(LFSR_PRELOAD)
  })

  it("steps the triangle on TIM6 and reports DAC underrun (RM0410 pp. 252, 317, 490, 505, ES0334 p. 10, RM0390 pp. 204, 238, 400, 407–409, 415, ES0298 p. 14)", () => {
    const chip = bareStm32(STM32F746IG)
    chip.write(DAC.DHR12R1, 100)
    chip.write(DAC.CR, TRIANGLE_WAVE(2, 0))
    const dor: number[] = []
    const forward = chip.mcu.dac.onOutput
    chip.mcu.dac.onOutput = (ch, v) => {
      if (ch === 0 && v !== null) dor.push(chip.mcu.dac.output(0))
      forward(ch, v)
    }
    chip.write(RCC_APB1ENR, chip.read(RCC_APB1ENR) | TIM6EN)
    chip.write(TIM6 + 0x28, 15)
    chip.write(TIM6 + 0x2c, 99)
    chip.write(TIM6 + 0x14, 1)
    chip.write(TIM6 + 0x04, 2 << 4)
    chip.write(TIM6 + 0x00, 1)
    chip.mcu.run(0.0028 + 50e-6)
    expect(dor.slice(0, 14)).toEqual([101, 102, 103, 104, 105, 106, 107, 106, 105, 104, 103, 102, 101, 100])
    expect(dor.slice(14, 28), "and again").toEqual(dor.slice(0, 14))
    expect(dor, "one step per TRGO: the UG that loads PSC (MMS = 000 puts UG on TRGO), then 28 updates in 2.8 ms — 10 kHz / 14 = 714 Hz").toHaveLength(1 + 28)

    for (const [profile, ram, requestsLeft] of [[STM32F767ZI, 0x20020000, 0], [STM32F446RE, 0x20000000, 1]] as const) {
      const { write, set, read, pending, run } = bareStm32(profile)
      run(2e-3)
      const sr = DAC.CR + 0x34
      const stream = 0x40026088
      set(0x40023830, 1 << 21)
      set(RCC_APB1ENR, TIM6EN | (1 << 29))
      write(DAC.CR, 0x3005)
      write(TIM6 + 4, 2 << 4)
      const update = () => {
        write(TIM6 + 0x14, 1)
        run(10e-6)
      }
      update()
      expect.soft(read(sr), "first request pending").toBe(0)
      update()
      expect.soft([read(sr), pending(54)], "DMAUDR1 and TIM6_DAC").toEqual([1 << 13, true])
      write(sr, 1 << 13)
      update()
      expect.soft(read(sr), "every further trigger raises it again while the request waits").toBe(1 << 13)
      write(ram, 0x678)
      write(stream + 4, 2)
      write(stream + 8, DAC.DHR12R1)
      write(stream + 12, ram)
      write(stream, (7 << 25) | (2 << 13) | (2 << 11) | (1 << 6) | 1)
      run(10e-6)
      expect.soft(read(DAC.DHR12R1), "pending request serviced despite DMAUDR1").toBe(0x678)
      write(sr, 1 << 13)
      update()
      expect.soft([read(sr), read(DAC.DOR1)], "acknowledged, W1C, next sample").toEqual([0, 0x678])
      expect.soft(read(stream + 4), `${profile.name} requests after W1C`).toBe(requestsLeft)
      set(0x40023820, 1 << 29)
      write(0x40023820, 0)
      write(stream, 0)
      write(0x4002600c, 0x3f << 16)
      write(stream + 4, 1)
      write(stream, (7 << 25) | (2 << 13) | (2 << 11) | (1 << 6) | 1)
      write(DAC.CR, 0x3005)
      update()
      expect.soft(read(stream + 4), `${profile.name} requests again after an RCC reset`).toBe(0)
    }
  })

  it("takes a sample by DMA at a trigger each 20 HCLK while the core executes 33-cycle loads (RM0390 p. 400; AN4566 Rev 6 Table 2: 11.25 MS/s, a sample each 16 HCLK)", () => {
    const TIM2 = 0x40000000
    const stream = 0x40026088
    const underrunAfter = (timerPeriodCycles: number) => {
      const { mcu, read, write, set } = bareStm32(STM32F446RE)
      mcu.run(2e-3)
      const vldmiaR0S0ToS31 = [0xec90, 0x0a20]
      const branchBack = 0xe7fc
      ;[...vldmiaR0S0ToS31, branchBack].forEach((half, i) => mcu.bus.write16(0x20001000 + 2 * i, half))
      write(0xe000ed88, 0x00f00000)
      set(0x40023830, 1 << 21)
      set(RCC_APB1ENR, 1 | (1 << 29))
      write(TIM2 + 0x2c, timerPeriodCycles - 1)
      write(TIM2 + 4, 2 << 4)
      write(stream + 4, 256)
      write(stream + 8, DAC.DHR12R1)
      write(stream + 12, 0x20000000)
      write(stream, (7 << 25) | (1 << 13) | (1 << 11) | (1 << 10) | (1 << 8) | (1 << 6) | 1)
      write(DAC.CR, 1 | (1 << 2) | (4 << 3) | (1 << 12))
      mcu.cpu.r[0] = 0x20000000
      mcu.cpu.sleeping = false
      mcu.cpu.pc = 0x20001000
      write(TIM2, 1)
      mcu.run((200 * timerPeriodCycles) / 16e6)
      return [read(DAC.CR + 0x34), Math.abs(256 - read(stream + 4) - 200) <= 2]
    }
    expect.soft(underrunAfter(20), "a trigger each 20 HCLK: DAC_SR, 200 samples").toEqual([0, true])
    expect.soft(underrunAfter(2), "a trigger each 2 HCLK, faster than a transfer").toEqual([1 << 13, false])
  })
})
