/**
 * Where the STM32F4 lines and the F746 differ from one another: RM0090 Rev 22 (F405/F407, F429), RM0368 Rev 6 (F401),
 * RM0383 Rev 4 (F411), RM0385 Rev 9 (F746). The L476 has its own tables in stm32l476-registers.test.ts.
 */
import { describe, expect, it } from "vitest"
import { STM32F401CC, STM32F401CE, STM32F405RG, STM32F407VG, STM32F407ZG, STM32F411CE, STM32F429ZI, STM32F446RE, STM32F746IG, STM32F767ZI, type ChipProfile } from "@/mcu/chip"
import { LocalCore, makeCore } from "@/sim/core-host"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { coreOn } from "../lib/core-on"
import { registerScript } from "../lib/register-script"
import { started } from "../lib/run-bench"
import { F401_DMA1_REQUESTS, F401_DMA2_REQUESTS, F411_DMA1_REQUESTS, F411_DMA2_REQUESTS } from "@/mcu/periph/dma"
import { parsePad } from "@/mcu/stm32f429"
import { bareStm32, type BareStm32 } from "../lib/bare-stm32"

const RCC = 0x40023800
const FLASH = 0x40023c00
const PWR = 0x40007000
const SYSCFG = 0x40013800
const ADC1 = 0x40012000
const ADC_CCR = 0x40012304
const IDCODE = 0xe0042000
const ICTR = 0xe000e004
const STIR = 0xe000ef00
const F40X = [STM32F405RG, STM32F407VG, STM32F407ZG]
const F401 = [STM32F401CC, STM32F401CE]
const KB = 1024

const each = <T extends { chips: ChipProfile[] }>(table: T[], check: (chip: BareStm32, row: T, name: string, profile: ChipProfile) => void) => {
  for (const row of table) for (const profile of row.chips) check(bareStm32(profile), row, profile.name, profile)
}
const hex = (values: number[]) => values.map((v) => (v >>> 0).toString(16))

describe("STM32 identity and memory", () => {
  it("answers DBGMCU_IDCODE with the part's DEV_ID and a revision its errata sheet lists", () => {
    each([
      { chips: F40X, dev: 0x413, revisions: [0x1001, 0x1003, 0x1007, 0x100f, 0x101f] }, // §38.6.1, ES0182 Table 2
      { chips: [STM32F401CC], dev: 0x423, revisions: [0x1001] }, // RM0368 §23.6.1, ES0222 Table 2
      { chips: [STM32F401CE], dev: 0x433, revisions: [0x1001] }, // RM0368 §23.6.1, ES0299 Table 2
      { chips: [STM32F411CE], dev: 0x431, revisions: [0x1000] }, // RM0383 §23.6.1
    ], ({ read }, { dev, revisions }, name) => {
      expect.soft(read(IDCODE) & 0xffff, name).toBe(dev)
      expect.soft(revisions, name).toContain(read(IDCODE) >>> 16)
    })
  })

  it("boots by chip id and reads the signature (RM0390 pp. 62–63, 142, 149, 193–194, 235, 1283, 1297–1301, 1310–11, ES0298 p. 1, PM0214 pp. 65, 224, 227, 232, 238–239, 242, 250, 253, RM0410 pp. 81, 314, 1898, 1925–26, PM0253 pp. 30, 194, 220, 245–247)", () => {
    const boot = (id: string, stack: number) => {
      const core = makeCore(id, undefined, null)
      if (!(core instanceof LocalCore)) throw new Error("expected a local STM32")
      const loadIdAddressThenRead = 0x68004801
      const waitForInterrupt = 0xe7fdbf30
      core.load(new Uint32Array([stack, 0x08000009, loadIdAddressThenRead, waitForInterrupt, IDCODE]).buffer, "identify.bin")
      core.runUntil(2e-3)
      return core.mcu
    }
    const f446 = boot("stm32f446re", 0x20020000)
    const f767 = boot("stm32f767zi", 0x20080000)
    for (const [mcu, idcode, cpuid, calib, pkg, code] of [
      [f446, 0x10000421, 0x410fc241, 0x4000493e, 0x1fff7bf0, 0],
      [f767, 0x10010451, 0x411fc270, 18750, 0x1ff0f7e0, 0x200],
    ] as const) {
      expect.soft(mcu.cpu.r[0], "DBGMCU_IDCODE in R0").toBe(idcode)
      expect.soft(mcu.bus.read32(0xe000ed00), "CPUID").toBe(cpuid)
      expect.soft(mcu.bus.read32(0xe000e01c), "SysTick calibration").toBe(calib)
      expect.soft(mcu.bus.read16(pkg) & 0x700, "package").toBe(code)
    }
    expect.soft(f446.bus.read32(0xe000ed08), "reset vector alias").toBe(0)
    f446.bus.write32(0xe000ed08, 0xffffffff)
    expect.soft(f446.bus.read32(0xe000ed08), "VTOR alignment").toBe(0x3ffffe00)
    const memory = f446.bus
    const bit21OfWord = 0x22000000 + 0x100 * 32 + 21 * 4
    for (const size of [1, 2, 4] as const) {
      memory.write32(0x20000100, 0)
      memory.write(bit21OfWord, 1, size)
      expect.soft([memory.read32(0x20000100), memory.read(bit21OfWord, size), memory.read(bit21OfWord + 4, size)], `bit-band alias, ${size} bytes`).toEqual([1 << 21, 1, 0])
    }
    expect.soft(memory.peek(0x1fff77fc, 4), "last word of system memory").not.toBeNull()
    expect.soft(memory.peek(0x1fff7800 - 0x7800 - 4, 4), "nothing below it").toBeNull()
    memory.write32(RCC + 0x44, 1 << 14)
    memory.write32(0x2001bffc, 0x446)
    memory.write32(SYSCFG, 3)
    expect.soft(memory.read32(0x1bffc), "SRAM1 remap").toBe(0x446)
    expect.soft(memory.peek(0x1c000, 4), "SRAM2 has no alias").toBeNull()
    memory.write32(SYSCFG, 4)
    expect.soft(memory.peek(0, 4), "no SDRAM on RE").toBeNull()
    memory.write32(RCC + 0x24, 1 << 14)
    memory.write32(RCC + 0x24, 0)
    expect.soft(memory.peek(0, 4), "SYSCFG reset restores flash").toBe(0x20020000)
    const usageFaultNoCoprocessor = 1 << 19
    for (const [access, fault] of [[0x00500000, usageFaultNoCoprocessor], [0x00f00000, 0]]) {
      const { cpu, bus: ram } = bareStm32(STM32F446RE).mcu
      const strR0ToR1 = 0x6008, movR0One = 0x2001, msrControl = [0xf380, 0x8814], isb = [0xf3bf, 0x8f6f], vmovS0R0 = [0xee00, 0x0a10], branchToSelf = 0xe7fe
      const code = [strR0ToR1, ...isb, ...vmovS0R0, movR0One, ...msrControl, ...isb, ...vmovS0R0, branchToSelf]
      code.forEach((half, i) => ram.write16(0x20001000 + 2 * i, half))
      cpu.r[0] = access
      cpu.r[1] = 0xe000ed88
      cpu.sleeping = false
      cpu.pc = 0x20001000
      for (let i = 0; i < 3; i++) cpu.step()
      expect.soft([cpu.sBits[0], ram.read32(0xe000ed28)], `privileged VMOV with CPACR = 0x${access.toString(16)}`).toEqual([access, 0])
      for (let i = 0; i < 5; i++) cpu.step()
      expect.soft(ram.read32(0xe000ed28), `unprivileged VMOV with CPACR = 0x${access.toString(16)}`).toBe(fault)
    }
    const [aligned, odd, unmapped] = [0x20000200, 0x20000201, 0x20030000]
    const [trapped, busFault] = [0x01000000, 0x8200]
    for (const [text, code, address, faults, trapFaults] of [
      ["LDR", [0x6808], odd, 0, trapped],
      ["STR", [0x6008], odd, 0, trapped],
      ["LDRH", [0x8808], odd, 0, trapped],
      ["STRH", [0x8008], odd, 0, trapped],
      ["LDRT", [0xf851, 0x0e00], odd, 0, trapped],
      ["LDRB", [0x7808], odd, 0, 0],
      ["LDR aligned", [0x6808], aligned, 0, 0],
      ["LDM", [0xc905], odd, trapped, trapped],
      ["STM", [0xe881, 0x0005], odd, trapped, trapped],
      ["LDMDB", [0xe911, 0x0005], odd, trapped, trapped],
      ["LDRD", [0xe9d1, 0x0200], odd, trapped, trapped],
      ["STRD", [0xe9c1, 0x0200], odd, trapped, trapped],
      ["LDREX", [0xe851, 0x0f00], odd, trapped, trapped],
      ["STREX", [0xe841, 0x0200], odd, trapped, trapped],
      ["LDREXH", [0xe8d1, 0x0f5f], odd, trapped, trapped],
      ["STREXH", [0xe8c1, 0x0f52], odd, trapped, trapped],
      ["VLDR", [0xed91, 0x0a00], odd, trapped, trapped],
      ["VSTM", [0xec81, 0x0a01], odd, trapped, trapped],
      ["LDR past the SRAM", [0x6808], unmapped, busFault, busFault],
    ] as const) {
      const outcome = [0x200, 0x208].map((ccr) => {
        const { mcu, read, write } = bareStm32(STM32F446RE)
        code.forEach((half, i) => mcu.bus.write16(0x20001000 + 2 * i, half))
        write(0xe000ed88, 0x00f00000)
        write(0xe000ed24, 7 << 16)
        write(0xe000ed14, ccr)
        mcu.cpu.r[1] = address
        mcu.cpu.sleeping = false
        mcu.cpu.pc = 0x20001000
        mcu.cpu.step()
        return [read(0xe000ed28), read(0xe000ed2c), mcu.cpu.r[1], ...(faults === busFault ? [read(0xe000ed38)] : [])]
      })
      const bfar = faults === busFault ? [unmapped] : []
      expect.soft(outcome, `${text}: CFSR, HFSR, R1 without and with UNALIGN_TRP`).toEqual([[faults, 0, address, ...bfar], [trapFaults, 0, address, ...bfar]])
    }
    // Arm DDI 0403E.e pp. A3-74–75, B1.5.6, B1.5.8: CLREX, STREX, exception entry and return open the monitor; 100166 §3.6: it holds no address.
    const [ldrex, strex, strexElsewhere, clrex] = [[0xe851, 0x0f00], [0xe841, 0x3200], [0xe841, 0x3201], [0xf3bf, 0x8f2f]]
    for (const [what, code, interrupted, refused, stored] of [
      ["LDREX, STREX", [ldrex, strex], false, 0, 7],
      ["LDREX, STREX to another address", [ldrex, strexElsewhere], false, 0, 0],
      ["STREX alone", [strex], false, 1, 0],
      ["LDREX, CLREX, STREX", [ldrex, clrex, strex], false, 1, 0],
      ["LDREX, STREX, STREX", [ldrex, strex, strex], false, 1, 7],
      ["LDREX, an interrupt, STREX", [ldrex, strex], true, 1, 0],
    ] as const) {
      const { mcu, run, enableIrq, pend, read, write } = bareStm32(STM32F446RE)
      run(2e-3)
      code.flat().forEach((half, i) => mcu.bus.write16(0x20001000 + 2 * i, half))
      const [cell, last] = [0x20000200, 0x20001000 + 2 * code.flat().length]
      write(cell, 0)
      mcu.cpu.r.set([cell, 0xffffffff, 7], 1)
      mcu.cpu.sleeping = false
      mcu.cpu.pc = 0x20001000
      mcu.cpu.step()
      if (interrupted) {
        enableIrq(28)
        pend(28)
      }
      for (let i = 0; i < 20 && mcu.cpu.pc !== last; i++) mcu.cpu.step()
      expect.soft([mcu.cpu.pc, mcu.cpu.r[2], read(cell)], `${what}: PC, STREX status, memory`).toEqual([last, refused, stored])
    }
    // ES0298 p. 9: 1 + AHB/APB prescaler cycles on APB, two AHB cycles for a block on AHB; DSB is a workaround.
    const [strR0R1, strR0R2, nop, dsb] = [[0x6008], [0x6010], [0xbf00], [0xf3bf, 0x8f4f]]
    for (const [what, enable, block, between, reported] of [
      ["GPIOA at once", 0x30, 0x40020014, [], true],
      ["GPIOA after three NOPs", 0x30, 0x40020014, [nop, nop, nop], false],
      ["GPIOA after DSB", 0x30, 0x40020014, [dsb], false],
      ["TIM2 at once", 0x40, 0x40000024, [], true],
      ["TIM2 after three NOPs", 0x40, 0x40000024, [nop, nop, nop], false],
    ] as const) {
      const { mcu, reported: reports } = bareStm32(STM32F446RE)
      const code = [strR0R1, ...between, strR0R2].flat()
      code.forEach((half, i) => mcu.bus.write16(0x20001000 + 2 * i, half))
      mcu.cpu.r[0] = 1
      mcu.cpu.r[1] = RCC + enable
      mcu.cpu.r[2] = block
      mcu.cpu.sleeping = false
      mcu.cpu.pc = 0x20001000
      for (let i = 0; i < between.length + 2; i++) mcu.cpu.step()
      expect.soft(reports().some((r) => r.includes("ES0298 2.2.7")), what).toBe(reported)
    }
    f446.bus.write32(IDCODE + 8, 0xffffffff)
    f446.reset("system")
    expect.soft(f446.bus.read32(IDCODE + 8), "APB1 freeze mask survives SYSRESETREQ").toBe(0x07e01dff)
    f446.reset("por")
    expect.soft(f446.bus.read32(IDCODE + 8), "POR clears debug configuration").toBe(0)
    const { bus } = f767
    expect.soft(bus.read16(0x1ff0f442), "flash KiB").toBe(2048)
    for (const [address, size] of [[0xe000ef90, 5], [0xe000ef94, 8]]) {
      const tcm = address === 0xe000ef90 ? "ITCM" : "DTCM"
      expect.soft(bus.read32(address) >>> 3, tcm).toBe(size)
      bus.write32(address, 1)
      expect.soft(bus.read32(address), `${tcm} enabled`).toBe((size << 3) | 1)
      bus.write32(address, 0)
      expect.soft(bus.read32(address), `${tcm} disabled`).toBe(size << 3)
    }
    for (const [select, id] of [[0, 0xf00fe019], [1, 0xf01fe009]]) {
      bus.write32(0xe000ed84, select)
      expect.soft(bus.read32(0xe000ed80), select ? "I-cache" : "D-cache").toBe(id)
    }
  })

  it("refuses double arithmetic on a single-precision FPU (Arm DDI 0403E.e pp. A4-120, A7-459–498, DDI 0489D Table 8-2, PM0253 p. 30)", () => {
    const [CFSR, HFSR, MVFR0] = [0xe000ed28, 0xe000ed2c, 0xe000ef40]
    const [undefinstr, forced] = [1 << 16, 1 << 30]
    const doubles = {
      "vadd.f64": 0xee310b02, "vsub.f64": 0xee310b42, "vmul.f64": 0xee210b02, "vnmul.f64": 0xee210b42, "vdiv.f64": 0xee810b02,
      "vmla.f64": 0xee010b02, "vmls.f64": 0xee010b42, "vnmla.f64": 0xee110b42, "vnmls.f64": 0xee110b02,
      "vfma.f64": 0xeea10b02, "vfms.f64": 0xeea10b42, "vfnma.f64": 0xee910b42, "vfnms.f64": 0xee910b02,
      "vsqrt.f64": 0xeeb10bc1, "vabs.f64": 0xeeb00bc1, "vneg.f64": 0xeeb10b41, "vmov.f64 d0, d1": 0xeeb00b41, "vmov.f64 d0, #1": 0xeeb70b00,
      "vcmp.f64": 0xeeb40b41, "vcmpe.f64 #0": 0xeeb50bc0, "vcvt.f64.f32": 0xeeb70ac1, "vcvt.f32.f64": 0xeeb70bc1,
      "vcvt.f64.s32": 0xeeb80bc1, "vcvt.s32.f64": 0xeebd0bc1, "vcvtr.u32.f64": 0xeebc0b41, "vcvt.f64.s16 #4": 0xeeba0b46, "vcvt.u32.f64 #4": 0xeebf0bce,
      "vcvtb.f64.f16": 0xeeb20b41, "vcvtt.f16.f64": 0xeeb30bc1, "vseleq.f64": 0xfe010b02, "vmaxnm.f64": 0xfe810b02, "vminnm.f64": 0xfe810b42,
      "vcvta.s32.f64": 0xfebc0bc1, "vrinta.f64": 0xfeb80b41, "vrintr.f64": 0xeeb60b41, "vrintx.f64": 0xeeb70b41, "vrintz.f64": 0xeeb60bc1,
    }
    const transfers = {
      "vldr d0": 0xed900b00, "vstr d0": 0xed800b00, "vldmia {d0-d1}": 0xec900b04, "vstmia {d0-d1}": 0xec800b04, "vpush {d0}": 0xed2d0b02, "vpop {d0}": 0xecbd0b02,
      "vmov d0, r1, r2": 0xec421b10, "vmov r1, r2, d0": 0xec521b10, "vmov.32 d0[1], r1": 0xee201b10, "vmov.32 r1, d0[1]": 0xee301b10, "vmov.32 d3[0], r1": 0xee031b10,
    }
    const roundings = { "vselgt.f32": 0xfe300a81, "vmaxnm.f32": 0xfe800a81, "vcvta.s32.f32": 0xfebc0ae0, "vrintz.f32": 0xeeb60ae0 }
    const faults = (chip: ChipProfile, instructions: Record<string, number>) => Object.entries(instructions).map(([text, code]) => {
      const { mcu, read, write } = bareStm32(chip)
      mcu.bus.write16(0x20001000, code >>> 16)
      mcu.bus.write16(0x20001002, code & 0xffff)
      write(0xe000ed88, 0x00f00000)
      mcu.cpu.r[0] = 0x20000200
      mcu.cpu.r[13] = 0x20002000
      mcu.cpu.sleeping = false
      mcu.cpu.pc = 0x20001000
      mcu.cpu.step()
      return [text, read(CFSR), read(HFSR)]
    })
    const all = (instructions: Record<string, number>, legal: boolean) => Object.keys(instructions).map((text) => legal ? [text, 0, 0] : [text, undefinstr, forced])
    each([
      { chips: [STM32F407VG, STM32F429ZI, STM32F446RE], mvfr: [0x10110021, 0x11000011, 0], fp64: false, fpv5: false },
      { chips: [STM32F746IG], mvfr: [0x10110021, 0x11000011, 0x40], fp64: false, fpv5: true },
      { chips: [STM32F767ZI], mvfr: [0x10110221, 0x12000011, 0x40], fp64: true, fpv5: true },
    ], ({ read }, { mvfr, fp64, fpv5 }, name, chip) => {
      expect.soft(hex([0, 4, 8].map((at) => read(MVFR0 + at))), `${name}: MVFR0–2`).toEqual(hex(mvfr))
      expect.soft(faults(chip, doubles), `${name}: CFSR and HFSR after double-precision arithmetic`).toEqual(all(doubles, fp64))
      expect.soft(faults(chip, transfers), `${name}: after D-register transfers`).toEqual(all(transfers, true))
      expect.soft(faults(chip, roundings), `${name}: after FPv5 single-precision instructions`).toEqual(all(roundings, fpv5))
    })
    const { cpu, bus } = bareStm32(STM32F746IG).mcu
    const [vmovUpperHalfOfD3FromR1, vmovR2FromUpperHalfOfD3] = [[0xee23, 0x1b10], [0xee33, 0x2b10]]
    ;[...vmovUpperHalfOfD3FromR1, ...vmovR2FromUpperHalfOfD3].forEach((half, i) => bus.write16(0x20001000 + 2 * i, half))
    bus.write32(0xe000ed88, 0x00f00000)
    cpu.r[1] = 0x746
    cpu.sleeping = false
    cpu.pc = 0x20001000
    cpu.step()
    cpu.step()
    expect.soft([cpu.sBits[6], cpu.sBits[7], cpu.r[2]], "D3[1] is S7").toEqual([0, 0x746, 0x746])
  })

  it("has the NVIC lines of its vector table and none after the last (RM0410 p. 319, RM0390 pp. 235–239)", () => {
    each([
      { chips: F40X, last: 81 }, // FPU, RM0090 Table 62
      { chips: [STM32F429ZI], last: 90 }, // DMA2D, RM0090 §12.1.2
      { chips: F401, last: 84 }, // SPI4, RM0368 Table 38
      { chips: [STM32F411CE], last: 85 }, // SPI5, RM0383 Table 37
      { chips: [STM32F746IG], last: 97 }, // SPDIFRX, RM0385 Table 44
      { chips: [STM32F767ZI], last: 109 },
      { chips: [STM32F446RE], last: 96, reserved: [61, 62, 79, 80, 82, 83, 85, 86, 88, 89, 90] },
    ], (chip, { last, reserved = [] }, name) => {
      for (const irq of [last, last + 1, ...reserved]) {
        chip.write(STIR, irq)
        expect.soft(chip.pending(irq), `${name}: line ${irq}`).toBe(irq === last)
      }
      expect.soft(chip.read(ICTR), `${name}: ICTR counts them in 32s`).toBe(last >> 5)
    })
  })

  it("has its own SRAM, CCM and flash sectors (RM0410 pp. 81, 88, RM0390 pp. 60, 65)", () => {
    const flash = (big: number) => [16, 16, 16, 16, 64, ...Array<number>(big).fill(128)]
    each([
      { chips: F40X, ram: [[0x20000000, 128], [0x10000000, 64]], sectors: flash(7) }, // §2.3.1, Tables 3, 5
      { chips: [STM32F401CC], ram: [[0x20000000, 64]], sectors: flash(1) }, // RM0368 Tables 3, 5
      { chips: [STM32F401CE], ram: [[0x20000000, 96]], sectors: flash(3) }, // RM0368 Tables 4, 5
      { chips: [STM32F411CE], ram: [[0x20000000, 128]], sectors: flash(3) }, // RM0383 §2.3.1, Table 4
      { chips: [STM32F446RE], ram: [[0x20000000, 112], [0x2001c000, 16]], sectors: flash(3) },
      { chips: [STM32F767ZI], ram: [[0x20000000, 128], [0x20020000, 368], [0x2007c000, 16], [0, 16]], sectors: [32, 32, 32, 32, 128, 256, 256, 256, 256, 256, 256, 256] },
    ], ({ read, write }, { ram, sectors }, name, { memory, flash }) => {
      expect.soft(memory.filter((m) => m.kind === "ram").map((m) => [m.base, m.size / KB]), name).toEqual(ram)
      expect.soft([flash.banks, flash.sectors.map((s) => s / KB)], name).toEqual([1, sectors])
      expect.soft(memory.find((m) => m.kind === "flash")!.size / KB, name).toBe(sectors.reduce((a, b) => a + b))
      for (const [base, size] of ram) {
        const last = base + size * KB - 4
        write(last, 0x12345678)
        expect.soft(read(last), `${name}: last word at 0x${last.toString(16)}`).toBe(0x12345678)
      }
    })
  })

  it("has the USARTs, SPIs, I²Cs and timers of its memory map (RM0410 pp. 79–80, RM0390 pp. 58–59)", () => {
    const numbers = (name: string, ...n: number[]) => n.map((i) => `${name}${i}`)
    const six = ["USART1", "USART2", "USART3", "UART4", "UART5", "USART6"]
    const small = { usart: numbers("USART", 1, 2, 6), i2c: numbers("I2C", 1, 2, 3), tim: numbers("TIM", 1, 2, 3, 4, 5, 9, 10, 11) }
    each<{ chips: ChipProfile[]; usart?: string[]; spi?: string[]; i2c: string[]; tim?: string[] }>([
      { chips: F40X, usart: six, spi: numbers("SPI", 1, 2, 3), i2c: numbers("I2C", 1, 2, 3) }, // RM0090 Table 1
      { chips: [STM32F446RE], usart: six, spi: numbers("SPI", 1, 2, 3, 4), i2c: numbers("I2C", 1, 2, 3), tim: numbers("TIM", 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14) },
      { chips: [STM32F429ZI], i2c: numbers("I2C", 1, 2, 3) }, // RM0090 Table 1
      { chips: F401, spi: numbers("SPI", 1, 2, 3, 4), ...small }, // RM0368 Table 1
      { chips: [STM32F411CE], spi: numbers("SPI", 1, 2, 3, 4, 5), ...small }, // RM0383 Table 1
      { chips: [STM32F746IG], i2c: numbers("I2C", 1, 2, 3, 4) }, // RM0385 Table 1
      { chips: [STM32F767ZI], usart: [...six, "UART7", "UART8"], spi: numbers("SPI", 1, 2, 3, 4, 5, 6), i2c: numbers("I2C", 1, 2, 3, 4), tim: numbers("TIM", 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14) },
    ], ({ mcu }, { chips: _, ...want }, name) => {
      const have = { usart: mcu.usart.map((x) => x.name), spi: mcu.spi.map((x) => x.name), i2c: mcu.i2c.map((x) => x.name), tim: mcu.tim.map((x) => x.spec.name) }
      expect.soft(have, name).toMatchObject(want)
    })
    expect(bareStm32(STM32F411CE).mcu.adc).toHaveLength(1)
  })

  it("distinguishes absent blocks from unmodelled peripheral windows (RM0410 pp. 77–80, DS10693 pp. 67–70)", () => {
    const at = ({ mcu }: BareStm32) => (addr: number) => mcu.bus.peripheralAt(addr)?.name ?? ""
    each([{ chips: F40X }], (chip, _, name) => {
      expect.soft(chip.mcu.gpio, `${name}: GPIOA–I`).toHaveLength(9)
      expect.soft([0x40016800, 0x4002b000, 0x40015800].map(at(chip)).join(), name).not.toMatch(/LTDC|DMA2D|SAI/)
      expect.soft(chip.mcu.fmc.def(0x00), `${name}: FSMC_BCR1`).toBeDefined()
      expect.soft(chip.mcu.fmc.def(0x140), `${name}: no SDRAM registers, §36.6.9`).toBeUndefined()
    })
    const f411 = bareStm32(STM32F411CE)
    for (const port of [0, 1, 2, 3, 4, 7]) expect.soft(at(f411)(0x40020000 + 0x400 * port), `F411 port ${port}`).toMatch(/GPIO/)
    expect.soft([0x40021400, 0x40021800, 0x40007400, 0xa0000000, 0x40024000, 0x40016800, 0x4002b000].map(at(f411)).join(), "F411").not.toMatch(/GPIO|DAC|FMC|FSMC|BKPSRAM|LTDC|DMA2D/)
    expect.soft(f411.mcu.bkpsram, "F411").toBeNull()
    const f446 = bareStm32(STM32F446RE)
    for (const [address, block] of [
      [0x40004000, "SPDIFRX"], [0x40006000, "FMPI2C1"], [0x40012c00, "SDIO"],
      [0x40029ffc, "0x40029c00"], [0x40016800, "0x40016800"], [0x40003400, "0x40003400"],
    ] as const) {
      f446.read(address)
      expect.soft(f446.reported(), block).toContain(block)
    }
    const f767 = bareStm32(STM32F767ZI)
    for (const [address, block] of [
      [0x40011c00, "SDMMC2"], [0x40017400, "DFSDM1"], [0x40017800, "MDIOS"],
      [0x50051ffc, "JPEG"], [0xa0001000, "QUADSPI"], [0x90000000, "QUADSPI memory"],
    ] as const) {
      f767.read(address)
      expect.soft(f767.reported(), `0x${address.toString(16)} in the inspector`).toContain(block)
    }
  })
})

describe("STM32 flash interface", () => {
  it("keeps three LATENCY bits on the F40x (RM0090 §3.9.1) and four on the others (RM0390 p. 80)", () => {
    each([{ chips: F40X, kept: 7 }, { chips: [STM32F429ZI, STM32F446RE, STM32F411CE, ...F401], kept: 15 }], ({ mcu, read, write }, { kept }, name) => {
      write(FLASH, 0xf)
      expect.soft([read(FLASH) & 0xf, mcu.cpu.flashTiming.latency], name).toEqual([kept, kept])
    })
    const { mcu, write } = bareStm32(STM32F446RE)
    const line = 0x08001000 >>> 4
    const waits = () => {
      const before = mcu.cpu.cycles
      mcu.cpu.dataPenalty(0x08001000)
      return [mcu.cpu.fetchCost(0x08001000, line), mcu.cpu.cycles - before]
    }
    const caches = 0x600
    write(FLASH, caches | 5)
    expect.soft([waits(), waits()], "a line costs its wait states once").toEqual([[5, 5], [0, 0]])
    for (const [reset, expected] of [[0x800, [5, 0]], [0x1000, [0, 5]]] as const) {
      write(FLASH, 5)
      write(FLASH, reset | 5)
      write(FLASH, caches | 5)
      expect.soft([waits(), waits()], `ACR reset bit 0x${reset.toString(16)} empties its own cache`).toEqual([expected, [0, 0]])
    }
  })

  it("sets WRPERR for an invalid sector (RM0090 §3.7.4, RM0383 §3.6.4, RM0410 p. 106, RM0390 pp. 78, 84)", () => {
    each([{ chips: [...F40X, STM32F429ZI, STM32F767ZI], sector: 12 }, { chips: [STM32F411CE, STM32F446RE], sector: 8 }], ({ read, write }, { sector }, name) => {
      write(FLASH + 0x04, 0x45670123)
      write(FLASH + 0x04, 0xcdef89ab)
      const erase = (1 << 1) | (sector << 3) | (2 << 8)
      write(FLASH + 0x10, erase)
      write(FLASH + 0x10, erase | (1 << 16))
      expect.soft(read(FLASH + 0x0c) & ((1 << 4) | (1 << 7)), name).toBe(1 << 4)
    })
  })

  it("protects the F446 array and raises EOP only on completion (RM0390 pp. 69–72, 78, 80–86, DS10693 pp. 111–112)", () => {
    const { mcu, write, read, run, pending, reset, reported } = bareStm32(STM32F446RE)
    const cr = FLASH + 16
    const sr = FLASH + 12
    const key = FLASH + 4
    const unlock = () => {
      write(key, 0x45670123)
      write(key, 0xcdef89ab)
    }
    write(cr, 0x03000201)
    expect.soft(read(cr), "LOCK covers interrupt enables").toBe(0x80000000)
    expect(() => write(key, 0)).toThrow(/write32.*40023c04/)
    unlock()
    expect.soft(read(cr), "bad key prevents retries").toBe(0x80000000)
    expect.soft(mcu.bus.read16(0x1fffc000), "factory option bits").toBe(0xaaed)
    reset("system")
    unlock()
    write(cr, 0x02000201)
    write(0x0806000e, 0)
    expect.soft([read(sr), pending(4)], "row crossing raises PGAERR and OPERR").toEqual([0x22, true])
    mcu.bus.write8(sr + 1, 1)
    expect.soft(read(sr), "upper lane leaves both flags alone").toBe(0x22)
    mcu.bus.write8(sr, 0x22)
    write(0x20000000, 0xe7fdbf00)
    mcu.cpu.pc = 0x20000000
    write(0x08060000, 0)
    run(8e-6)
    expect.soft(mcu.cpu.instructions, "code in SRAM runs during programming").toBeGreaterThan(0)
    expect.soft(read(sr), "program busy").toBe(0x10000)
    run(9e-6)
    expect.soft(read(sr), "EOPIE off").toBe(0)
    mcu.cpu.pc = 0x08000200
    write(cr, 0x0101013a)
    run(1.299)
    expect.soft([read(sr), read(cr) & 0x10000], "sector 7 x16 erase").toEqual([0x10000, 0x10000])
    run(0.002)
    expect.soft([read(sr), read(cr) & 0x10000, read(0x08060000)], "erase complete").toEqual([1, 0, 0xffffffff])
    const options = bareStm32(STM32F446RE)
    options.write(FLASH + 8, 0x08192a3b)
    options.write(FLASH + 8, 0x4c5d6e7f)
    options.write(FLASH + 20, (options.read(FLASH + 20) & ~0xf) | 2)
    options.run(0.1)
    expect.soft(options.reported().join(), "BOR level changed, no read protection (RM0390 p. 86)").not.toContain("RDP")
    mcu.setSupply(2.6)
    write(cr, 0x1033a)
    expect.soft(reported(), "x64 erase below its supply limit").toContainEqual(expect.stringContaining("x64 requires at least 2.7 V"))
  })

  it("swaps F767 views and serializes writes during bank erase (RM0410 pp. 88–89, 93, 98–114, 241, DS11532 pp. 151–152)", () => {
    const { read, write, set, reset, run, reported } = bareStm32(STM32F767ZI)
    const cr = FLASH + 0x10
    const options = FLASH + 0x14
    const start = 1 << 16
    const word = 2 << 8
    const bank1 = 0x08004000
    const bank2 = 0x08104000
    const programOptions = (value: number) => {
      write(FLASH + 8, 0x08192a3b)
      write(FLASH + 8, 0x4c5d6e7f)
      write(options, (value & ~1) | 2)
    }
    expect.soft(read(options), "factory OPTCR").toBe(0xffffaafd)
    expect.soft(read(0x1fff0000), "stored option and complement").toBe(0x5500aaff)
    programOptions(read(options) & ~(1 << 29))
    expect.soft(reported(), "undefined data after bank change").toContainEqual(expect.stringMatching(/nDBANK/))
    reset("system")
    write(FLASH + 4, 0x45670123)
    write(FLASH + 4, 0xcdef89ab)
    write(cr, word | 1)
    write(bank1, 0x11111111)
    run(20e-6)
    write(bank2, 0x22222222)
    run(20e-6)
    set(RCC + 0x44, 1 << 14)
    const views = () => [bank1, bank2, 0x00204000, 0x00304000].map(read)
    write(SYSCFG, 1 << 8)
    expect.soft(views(), "SWP_FB exchanges AXIM and ITCM together").toEqual([0x22222222, 0x11111111, 0x22222222, 0x11111111])
    const dual = read(options)
    programOptions(dual & ~(1 << 22))
    write(cr, word | (0x11 << 3) | 2 | start)
    expect.soft(read(FLASH + 12) & 0x10, "nWRP6 protects bank 2 sectors 0 and 1").toBe(0x10)
    write(FLASH + 12, 0x10)
    programOptions(dual)
    write(cr, word | (1 << 15) | start)
    run(7.999)
    expect.soft(read(FLASH + 12) & 0x10000, "x32 bank erase still busy").toBe(0x10000)
    run(0.00101)
    expect.soft(read(FLASH + 12) & 0x10000, "x32 bank erase takes 8 s").toBe(0)
    expect.soft(views(), "MER2 while swapped").toEqual([0xffffffff, 0x11111111, 0xffffffff, 0x11111111])
    write(SYSCFG, 0)
    expect.soft(views(), "bank 1 survives").toEqual([0x11111111, 0xffffffff, 0x11111111, 0xffffffff])
    write(cr, word | (1 << 15) | start)
    run(0.0001)
    write(cr, word | 1)
    write(bank2, 0xbeef)
    run(0.0001)
    expect.soft([read(cr), read(FLASH + 12), read(bank2)], "MER2 still owns the controller").toEqual([0x8200, 0x10000, 0xffffffff])
    run(7.99981)
    expect.soft(read(FLASH + 12), "program starts after the 8 s erase").toBe(0x10000)
    run(10e-6)
    expect.soft([read(cr), read(FLASH + 12), read(bank2)], "stalled stores resume in order").toEqual([0x201, 0, 0xbeef])
  })

  it("keeps the peripherals running while an erase stalls the core (RM0390 pp. 65, 69, 798, RM0410 p. 93)", () => {
    const USART2 = 0x40004400
    const IWDG = 0x40003000
    const f4 = { brr: 8, cr1: 0xc, enable: (1 << 13) | (1 << 3), dr: 4 }
    each([
      { chips: [STM32F407VG, STM32F411CE, STM32F429ZI, STM32F446RE], usart: f4 },
      { chips: [STM32F746IG, STM32F767ZI], usart: { brr: 0xc, cr1: 0, enable: (1 << 3) | 1, dr: 0x28 } },
    ], ({ mcu, write, set, run }, { usart }, name) => {
      run(5e-3)
      set(RCC + 0x30, 1)
      set(RCC + 0x40, 1 << 17)
      set(0x40020000, 2 << 4)
      set(0x40020020, 7 << 8)
      write(USART2 + usart.brr, 160)
      write(USART2 + usart.cr1, usart.enable)
      write(IWDG, 0xcccc)
      write(IWDG, 0x5555)
      write(IWDG + 8, 40)
      run(1e-3)
      write(IWDG, 0xaaaa)
      write(FLASH + 4, 0x45670123)
      write(FLASH + 4, 0xcdef89ab)
      mcu.digitalOut.length = 0
      const sentAt = mcu.time
      write(USART2 + usart.dr, 0x55)
      write(FLASH + 0x10, (1 << 3) | 2)
      write(FLASH + 0x10, (1 << 16) | (1 << 3) | 2)
      const edges: number[] = []
      for (let step = 0; step < 6; step++) {
        const from = mcu.time
        run(20e-6)
        const seen = mcu.digitalOut.splice(0)
        expect.soft(seen.every((edge) => edge.time >= from - 1e-9), `${name}: edges leave in the step they happen`).toBe(true)
        edges.push(...seen.map((edge) => Math.round((edge.time - sentAt) * 1e6)))
      }
      expect.soft(edges, `${name}: 0x55 at 10 µs a bit`).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90])

      run(6e-3)
      expect.soft(mcu.lastReset, `${name}: the watchdog bites during the erase`).toBe("iwdg")
    })
  })

  it("holds a DMA stream that reads the flash under an erase, and lets one that reads SRAM run (RM0390 pp. 69, 204, RM0410 p. 93)", () => {
    const [DMA1, USART2, SRAM] = [0x40026000, 0x40004400, 0x20020000 - 0x400]
    const [stream6, channel4MemoryToPeripheral] = [DMA1 + 0xa0, (4 << 25) | (1 << 10) | (1 << 6)]
    const f4 = { brr: 8, cr1: 0xc, cr3: 0x14, enable: (1 << 13) | (1 << 3), dr: 4 }
    each([
      { chips: [STM32F407VG, STM32F411CE, STM32F429ZI, STM32F446RE], usart: f4 },
      { chips: [STM32F746IG, STM32F767ZI], usart: { brr: 0xc, cr1: 0, cr3: 8, enable: (1 << 3) | 1, dr: 0x28 } },
    ], (_, { usart }, name, chip) => {
      const sentDuringErase = (source: number) => {
        const { read, write, set, run } = bareStm32(chip)
        run(5e-3)
        set(RCC + 0x30, 1 << 21)
        set(RCC + 0x40, 1 << 17)
        write(FLASH + 4, 0x45670123)
        write(FLASH + 4, 0xcdef89ab)
        write(USART2 + usart.brr, 160)
        write(USART2 + usart.cr3, 1 << 7)
        write(USART2 + usart.cr1, usart.enable)
        write(FLASH + 0x10, (1 << 3) | 2)
        write(FLASH + 0x10, (1 << 16) | (1 << 3) | 2)
        write(stream6 + 4, 100)
        write(stream6 + 8, USART2 + usart.dr)
        write(stream6 + 12, source)
        write(stream6, channel4MemoryToPeripheral | 1)
        run(1.05e-3)
        const during = 100 - read(stream6 + 4)
        run(2)
        run(1.05e-3)
        return [during === 0, 100 - read(stream6 + 4) > during]
      }
      expect.soft(sentDuringErase(SRAM), `${name}: from SRAM, 100 µs a byte`).toEqual([false, true])
      expect.soft(sentDuringErase(0x08000200), `${name}: from flash`).toEqual([true, true])
    })
  })

  it("has RDERR and SPRMOD on the F401 and F411 (RM0383 §3.8.4, §3.8.6), OPTCR1 only on the F42x", () => {
    for (const chip of [...F401, STM32F411CE]) {
      const { flash } = bareStm32(chip).mcu
      expect.soft(flash.def(0x0c)!.w1c! & (1 << 8), `${chip.name}: RDERR`).toBe(1 << 8)
      expect.soft(flash.def(0x14)!.rw! & (1 << 31), `${chip.name}: SPRMOD`).toBe(1 << 31)
    }
    expect.soft(bareStm32(STM32F411CE).read(FLASH + 0x14) & ~1, "F411 OPTCR reset").toBe(0x0fffaaec)
    for (const chip of [...F40X, STM32F411CE]) expect.soft(bareStm32(chip).mcu.flash.def(0x18), chip.name).toBeUndefined()
  })
})

describe("STM32 power, clock and system registers", () => {
  it("checks RCC resets and peripheral clocks (RM0410 pp. 74, 114, 142–145, 151, 163, 176, 180, 186–208, 231, 233, 1166, 1287, RM0390 pp. 143–158, 161–165)", () => {
    each<{ chips: ChipProfile[]; resets: [addr: number, value: number][] }>([
      { chips: F40X, resets: [[RCC + 0x50, 0x7e6791ff], [RCC + 0x60, 0x36fec9ff], [RCC + 0x64, 0x00075f33], [RCC + 0x84, 0x20003000], [PWR, 0x4000]] }, // RM0090 §7.3, §5.4.1
      { chips: [STM32F446RE], resets: [
        [RCC + 0x30, 0], [RCC + 0x50, 0x606790ff], [RCC + 0x54, 0x81], [RCC + 0x58, 3],
        [RCC + 0x60, 0x3fffc9ff], [RCC + 0x64, 0x00c77f33], [RCC + 0x84, 0x24003010], [RCC + 0x88, 0x04003010],
      ] },
      { chips: [STM32F429ZI], resets: [[RCC + 0x50, 0x7eef97ff]] }, // RM0090 §6.3.15
      { chips: [STM32F767ZI], resets: [[RCC + 0x40, 0x400], [RCC + 0x50, 0x7ef7b7ff], [RCC + 0x58, 3], [RCC + 0x60, 0xffffefff], [PWR, 0xc000]] },
      { chips: [...F401, STM32F411CE], resets: [[RCC + 0x50, 0x0061900f], [RCC + 0x60, 0x10e2c80f], [RCC + 0x64, 0x00077930], [RCC + 0x84, 0x24003000], [PWR, 0x8000]] }, // RM0383 §6.3.13–20, §5.4.1
    ], ({ read }, { resets }, name) => {
      expect.soft(hex(resets.map(([addr]) => read(addr))), name).toEqual(hex(resets.map(([, value]) => value)))
    })
    // Contents after each reset: github.com/uliano/brio docs/stm32f4/reset.md, measured on a NUCLEO-F446RE; Standby RM0390 p. 106.
    const noinit = bareStm32(STM32F446RE)
    for (const [cause, kept] of [["system", 0x446], ["iwdg", 0x446], ["standby", 0], ["system", 0x446], ["por", 0]] as const) {
      noinit.write(0x2001fff0, 0x446)
      noinit.reset(cause)
      expect.soft(noinit.read(0x2001fff0), `SRAM after ${cause}`).toBe(kept)
    }
    const last = bareStm32(STM32F446RE)
    last.run(2e-3)
    last.set(RCC + 0x30, 1)
    last.write(0x40020000, 1 << 10)
    last.mcu.digitalWatch.add(5)
    const [strPa5High, strSysresetreq] = [0x600a, 0x601c]
    for (const [i, half] of [strPa5High, strSysresetreq].entries()) last.mcu.bus.write16(0x20001000 + 2 * i, half)
    last.mcu.cpu.r.set([0x40020014, 1 << 5, 0xe000ed0c, 0x05fa0004], 1)
    last.mcu.cpu.sleeping = false
    last.mcu.cpu.pc = 0x20001000
    last.run(20e-6)
    expect.soft([last.mcu.lastReset, last.mcu.digitalOut.some((e) => e.pad.pin === 5 && e.level === true)], "PA5 goes high right before SYSRESETREQ: the circuit still sees it").toEqual(["system", true])
    const { read, write, set, clear, reset } = bareStm32(STM32F767ZI)
    const csr = RCC + 0x74
    reset("system")
    expect.soft(read(csr), "POR then software reset").toBe(0x1e000000)
    reset("iwdg")
    expect.soft(read(csr), "IWDG keeps both earlier causes").toBe(0x3e000000)
    write(csr, 1 << 24)
    reset("wwdg")
    expect.soft(read(csr), "WWDG after RMVF").toBe(0x44000000)
    reset("por")
    expect.soft(read(csr), "power reset clears history").toBe(0x0e000000)
    expect.soft(read(RCC + 0x54) & ~0x30, "AHB2 without CRYP and HASH").toBe(0xc3)
    expect.soft(read(RCC + 0x64) & ~(1 << 25), "APB2 without reserved bit 25").toBe(0x04f77fb3)
    set(RCC + 0x40, 1 << 28)
    set(PWR, 1 << 8)
    const gpioB = 0x40020400
    const brr = 0x4000480c
    const program = () => {
      write(gpioB, 1)
      write(gpioB + 24, 1)
      write(brr, 139)
    }
    const settings = () => [read(gpioB), read(gpioB + 20), read(brr)]
    program()
    expect.soft(settings(), "clock gates closed").toEqual([0, 0, 0])
    set(RCC + 0x30, 2)
    set(RCC + 0x40, 1 << 18)
    expect.soft(settings(), "unclocked writes ignored").toEqual([0x280, 0, 0])
    program()
    expect.soft(settings(), "clocked GPIOB and USART3").toEqual([1, 1, 139])
    write(RCC + 0x10, 2)
    write(RCC + 0x20, 1 << 18)
    write(RCC + 0x10, 0)
    write(RCC + 0x20, 0)
    expect.soft(settings(), "GPIOBRST and USART3RST").toEqual([0x280, 0, 0])
    const backup = 0x400028cc
    write(backup, 123)
    clear(RCC + 0x40, 1 << 10)
    write(backup, 456)
    expect.soft(read(backup), "RTCAPBEN off").toBe(0)
    set(RCC + 0x40, 1 << 10)
    expect.soft(read(backup), "BKP31R retained while the APB interface was gated").toBe(123)
    for (const [option, mode] of [[6, "Stop"], [7, "Standby"]] as const) {
      const chip = bareStm32(STM32F767ZI)
      chip.write(FLASH + 8, 0x08192a3b)
      chip.write(FLASH + 8, 0x4c5d6e7f)
      chip.write(FLASH + 20, (chip.read(FLASH + 20) & ~((1 << option) | 1)) | 2)
      chip.reset("system")
      chip.write(csr, 1 << 24)
      chip.set(RCC + 0x40, 1 << 28)
      chip.write(PWR, mode === "Stop" ? 0 : 2)
      chip.write(0xe000ed10, 4)
      chip.run(0.001)
      expect.soft(chip.read(csr), `reset on ${mode} entry`).toBe(0x84000000)
    }
  })

  it("runs the F446 from PLLR with independent audio and USB dividers (RM0390 pp. 66, 96, 111–114, 129–133, 146–149, 161–169, 826, 857–860, 871–873, DS10693 pp. 75–77, 80, 107–109, 128)", () => {
    const { mcu, read, write, set, run } = bareStm32(STM32F446RE, { busy: true })
    run(2e-3)
    set(RCC, 1 << 18)
    set(RCC, 1 << 16)
    write(RCC + 8, 1)
    write(RCC + 4, 0x48402d04)
    mcu.bus.write8(RCC + 5, 0)
    expect.soft(read(RCC + 4), "PLLN resists a byte write").toBe(0x48402d04)
    write(RCC + 0x84, (4 << 28) | (4 << 24) | (1 << 16) | (192 << 6) | 8)
    write(RCC + 0x88, (4 << 24) | (3 << 16) | (384 << 6) | 8)
    write(RCC + 0x8c, 2 << 27)
    write(RCC + 0x90, 0xffffffff)
    write(RCC + 0x94, 1 << 27)
    set(RCC, 0x15000000)
    write(RCC + 8, 0x9403)
    expect.soft(read(RCC + 8) & 12, "still on HSE before lock").toBe(4)
    write(RCC + 4, 0)
    write(RCC + 0x88, 0)
    run(301e-6)
    expect.soft([read(RCC + 8) & 12, mcu.clocks.sysclk], "pending switch to R, not P").toEqual([12, 90e6])
    expect.soft([mcu.rcc.i2sHz(1), mcu.rcc.i2sHz(2), mcu.rcc.pll48Hz()], "I2S1, I2S2 and CK48").toEqual([48e6, 90e6, 48e6])
    set(RCC + 0x40, 3 << 14)
    set(RCC + 0x44, 3 << 12)
    for (const [index, base, masterHz] of [[0, 0x40013000, 22.5e6], [1, 0x40003800, 12e6], [2, 0x40003c00, 12e6]]) {
      const label = `I2S${index + 1}`
      expect.soft(read(base + 0x20), `${label} reset divider`).toBe(2)
      write(base + 0x20, 0x202)
      write(base + 0x1c, 0x1a00)
      expect.soft(read(base + 0x1c), `${label} ASTREN and master TX`).toBe(0x1a00)
      set(base + 0x1c, 1 << 10)
      expect.soft(mcu.spi[index].mckHz(), `${label} master clock`).toBe(masterHz)
      write(base + 0x1c, 0)
    }
    write(0x4001341c, 0x1a00)
    expect.soft([read(0x40013408), read(0x4001341c), read(0x40013420)], "SPI4 has TXE but no audio registers").toEqual([2, 0, 0])
    expect.soft(read(RCC + 0x90), "CKGATENR").toBe(0x7f)
    write(RCC, 0)
    expect.soft(read(RCC) & 0x1010000, "active PLL and HSE protected").toBe(0x1010000)
    write(RCC + 8, 0x9402)
    write(RCC + 8, 0x9403)
    expect.soft(mcu.clocks.sysclk, "R already locked").toBe(90e6)
    write(RCC + 8, 0x9402)
    write(FLASH, 4)
    expect.soft(mcu.clockStatus().problems.join(), "normal scale 1 limit").toContain("168 MHz")
    expect.soft(mcu.clockStatus().problems.join(), "latency at 180 MHz").toContain("5 wait states")
    set(RCC, 1)
    run(4e-6)
    write(RCC + 8, 0x9400)
    set(RCC + 0x40, 1 << 28)
    set(PWR, 1 << 16)
    set(PWR, 1 << 17)
    run(44e-6)
    expect.soft(read(PWR + 4) & 0x30000, "ODRDY during the HSI switch").toBe(0x10000)
    run(2e-6)
    expect.soft(read(PWR + 4) & 0x30000, "ODSWRDY").toBe(0x30000)
    write(FLASH, 5)
    write(RCC + 8, 0x9402)
    set(RCC + 0x30, 1)
    write(0x40020020, 5 << 20)
    set(0x40020000, 2 << 10)
    write(0x40013000, 0x344)
    expect.soft([mcu.clocks.sysclk, mcu.clockStatus().problems], "over-drive").toEqual([180e6, [expect.stringContaining("ES0298 2.14.5")]])
    write(0x40013000, 0x344)
    write(0x40013400, 0x744)
    mcu.setSupply(2.7)
    expect.soft(mcu.clockStatus().problems.join(), "45 MHz at 2.7 V").not.toContain("SCK exceeds")
    mcu.setSupply(2.5)
    expect.soft(mcu.clockStatus().problems, "full duplex and receive-only at 45 MHz").toEqual(expect.arrayContaining([
      "SPI1 SCK exceeds 22.5 MHz (DS10693 Table 63)", "SPI4 SCK exceeds 22.5 MHz (DS10693 Table 63)",
    ]))
    expect.soft(mcu.clockStatus().problems.join(), "2.5 V").toContain("7 wait states")
    expect.soft(mcu.clockStatus().problems.join(), "45 MHz on PA5 at 2.5 V").toMatch(/SPI1.*22\.5 MHz/)
    for (const [volts, waits] of [[2.7, 7], [2.4, 8], [2.1, 8]]) {
      mcu.setSupply(volts)
      expect.soft(mcu.clockStatus().problems.join(), `lower guarantee at ${volts} V`).toContain(`${waits} wait states`)
    }
    expect.soft(mcu.clockStatus().problems.join(), "over-drive unavailable at 2.1 V").toContain("168 MHz")
  })

  it("routes PC13 through gated SYSCFG and wakes on both F446 pins (DS10693 p. 101, RM0390 pp. 113–115, 149, 193–198, 242–246, PM0214 p. 217, ES0298 p. 8)", () => {
    const { mcu, read, write, run, set, clearPending, pending, pad, enableIrq, reported } = bareStm32(STM32F446RE)
    run(2e-3)
    const exti = 0x40013c00
    write(SYSCFG + 20, 0x20)
    set(RCC + 0x44, 1 << 14)
    expect.soft(read(SYSCFG + 20), "EXTICR4 gated").toBe(0)
    write(SYSCFG + 20, 0x20)
    write(0xe0042004, 1 << 6)
    expect.soft(reported().filter((what) => /FMPI2C1|freeze/.test(what)), "EXTICR4 is no Fast-mode Plus request, TRACE_MODE no timer freeze").toEqual([])
    write(SYSCFG + 4, 0xffffffff)
    write(SYSCFG + 44, 0xffffffff)
    expect.soft([read(SYSCFG + 4), read(SYSCFG + 44)], "ADC and FM+ fields").toEqual([0x70000, 3])
    write(exti, 1 << 13)
    write(exti + 12, 1 << 13)
    pad("PC13", true)
    pad("PC13", false)
    clearPending(40)
    expect.soft(reported().join(), "PC13 toggled with LSE off").not.toContain("ES0298 2.2.10")
    expect.soft(pending(40), "ICPR cannot clear a held EXTI15_10").toBe(true)
    enableIrq(40)
    run(20e-6)
    expect.soft(mcu.cpu.ipsr === 56 || pending(40), "empty handler keeps retriggering").toBe(true)
    write(exti + 20, 1 << 13)
    clearPending(40)
    run(10e-6)
    expect.soft(pending(40), "PR released").toBe(false)
    set(RCC + 0x40, 1 << 28)
    set(PWR, 1 << 8)
    set(RCC + 0x70, 1)
    pad("PC13", true)
    expect.soft(reported().join(), "PC13 toggled beside a running LSE crystal").toContain("ES0298 2.2.10")
    for (const [pin, bit] of [["PA0", 8], ["PC13", 7]] as const) {
      const t = bareStm32(STM32F446RE, { busy: true })
      t.run(2e-3)
      t.write(PWR, 0)
      t.set(RCC + 0x40, 1 << 28)
      expect.soft(t.read(PWR), "PWR gated").toBe(0xc000)
      t.write(PWR + 4, 1 << bit)
      t.write(PWR, 2)
      t.write(0xe000ed10, 4)
      t.mcu.cpu.waitForInterrupt()
      expect.soft(t.mcu.powerMode, pin).toBe("standby")
      const before = t.mcu.cpu.cycles
      t.pad(pin, true)
      expect.soft(t.mcu.cpu.cycles - before, `${pin} Standby exit at 16 MHz`).toBe(325 * 16)
      t.run(1e-3)
      t.set(RCC + 0x40, 1 << 28)
      expect.soft(t.read(PWR + 4) & 0x183, pin).toBe((1 << bit) | 3)
      t.write(PWR, 4)
      expect.soft(t.read(PWR + 4) & 3, "CWUF is delayed").toBe(3)
      t.run(1e-6)
      expect.soft(t.read(PWR + 4) & 3, "SBF survives CWUF").toBe(2)
      t.reset("system")
      t.set(RCC + 0x40, 1 << 28)
      expect.soft(t.read(PWR + 4) & 0x183, "system reset keeps only SBF").toBe(2)
      t.write(PWR + 4, 1 << bit)
      expect.soft(t.read(PWR + 4) & 1, "already high when armed").toBe(1)
    }
  })

  it("checks F767 clock switching, APB limits, voltage scale, flash latency and PA5 SCK (RM0410 pp. 91, 123–125, 143, 165–166, 172–174, 206, 230, 315, DS11532 pp. 109–110, 139, 141, 175–176)", () => {
    for (const [vos, warnings] of [
      [1, [expect.stringContaining("144 MHz")]],
      [2, [expect.stringContaining("180 MHz")]],
      [3, []],
    ] as const) {
      const { read, write, set, mcu, pending } = bareStm32(STM32F767ZI)
      set(RCC + 0x40, 1 << 28)
      write(PWR, vos << 14)
      write(RCC + 12, 1 << 12)
      write(RCC + 4, (9 << 24) | (216 << 6) | 8)
      set(RCC, 1 << 24)
      mcu.run(299e-6)
      expect.soft(read(RCC) & (1 << 25), "432 MHz VCO still locking").toBe(0)
      expect.soft(pending(5), "no RCC interrupt before lock").toBe(false)
      mcu.run(2e-6)
      expect.soft(pending(5), "PLL ready wakes WFI").toBe(true)
      expect.soft(read(RCC + 12), "PLLRDYIE and PLLRDYF").toBe(0x1010)
      write(RCC + 12, 1 << 20)
      expect.soft(read(RCC + 12), "PLLRDYC clears the flag and reads zero").toBe(0)
      expect.soft(read(RCC) & (1 << 25), "PLL ready at the 300 µs bound").toBe(1 << 25)
      write(RCC + 8, 2)
      const apbWarnings = () => mcu.clockStatus().problems.filter((message) => message.includes("PCLK"))
      expect.soft(apbWarnings(), "without overdrive").toEqual([expect.stringMatching(/PCLK1.*45 MHz/), expect.stringMatching(/PCLK2.*90 MHz/)])
      write(RCC + 8, 0)
      set(PWR, 1 << 16)
      set(PWR, 1 << 17)
      write(RCC + 8, 2)
      expect.soft(apbWarnings(), "with overdrive").toEqual([expect.stringMatching(/PCLK1.*54 MHz/), expect.stringMatching(/PCLK2.*108 MHz/)])
      write(FLASH, 6)
      write(RCC + 8, (4 << 13) | (5 << 10) | 2)
      expect.soft(mcu.clocks.hclk, "PLL SYSCLK").toBe(216e6)
      set(PWR, 3 << 14)
      expect.soft((read(PWR) >>> 14) & 3, "PLL locks VOS").toBe(vos)
      expect.soft(mcu.clockStatus().problems.join(), "six WS ends at 210 MHz").toContain("7 wait states")
      write(FLASH, 7)
      expect.soft(mcu.clockStatus().problems, `VOS ${vos}`).toEqual(warnings)
      set(RCC + 0x30, 1)
      set(RCC + 0x44, 1 << 12)
      write(0x40020020, 5 << 20)
      set(0x40020000, 2 << 10)
      write(0x40013000, 0x344)
      expect.soft(mcu.clockStatus().problems, "54 MHz on PA5").toContainEqual(expect.stringMatching(/SPI1.*PA5.*40 MHz/))
      write(0x40013000, 0x34c)
      expect.soft(mcu.clockStatus().problems, "27 MHz on PA5").toEqual(warnings)
      write(RCC, read(RCC) & ~((1 << 24) | 1))
      expect.soft(read(RCC) & 0x3000003, "PLL SYSCLK protects PLL and HSI").toBe(0x3000003)
      set(RCC, 1 << 16)
      write(RCC + 8, 1)
      write(RCC, read(RCC) & ~(1 << 16))
      expect.soft(read(RCC) & 0x30000, "HSE SYSCLK protects HSE").toBe(0x30000)
      write(RCC, read(RCC) & ~((1 << 24) | 1))
      set(RCC, 1)
      mcu.run(2e-6)
      expect.soft(read(RCC) & 2, "HSI still starting").toBe(0)
      mcu.run(0.5e-6)
      expect.soft(read(RCC) & 2, "HSI ready after 2.2 µs").toBe(2)
    }
    const { mcu, set, write } = bareStm32(STM32F767ZI)
    set(RCC + 0x30, 0x84)
    set(RCC + 0x40, 1 << 28)
    set(PWR, 1 << 8)
    for (const [port, first, control, enable] of [[7, 0, RCC, 1 << 16], [2, 14, RCC + 0x70, 1]] as const) {
      const gpio = 0x40020000 + port * 0x400
      const drive = () => [first, first + 1].map((pin) => mcu.padDrive({ port, pin }))
      set(control, enable)
      write(gpio, 5 << (first * 2))
      write(gpio + 24, 3 << first)
      expect.soft(drive(), "crystal owns both pins").toEqual([null, null])
      write(control, control === RCC ? 1 : 0)
      expect.soft(drive(), "GPIO resumes").toEqual(["high", "high"])
      set(control, enable | (enable << 2))
      expect.soft(drive(), "bypass owns only the input").toEqual([null, "high"])
    }
  })

  it("wakes from Sleep, Stop and Standby (DS10693 pp. 76, 100–101, RM0390 pp. 92–94, 101–115, 147, 156, 549, 563, DS11532 p. 133, RM0410 pp. 82, 139–149, 1149, ES0334 pp. 2, 6)", () => {
    for (const [mode, cr, cycles, profile = STM32F767ZI] of [
      ["Sleep", 0, 6, STM32F446RE],
      ["Sleep", 0x100200, 33.5 * 16, STM32F446RE],
      ["Stop", 0, 12.8 * 16, STM32F446RE],
      ["Stop", 1 << 9, 104.9 * 16, STM32F446RE],
      ["Stop", 1, 20.6 * 16, STM32F446RE],
      ["Stop", (1 << 9) | 1, 112.8 * 16, STM32F446RE],
      ["Stop", 0xc0800, 110 * 16, STM32F446RE],
      ["Stop", 0xc0401, 114.4 * 16, STM32F446RE],
      ["Sleep", 0, 13],
      ["Stop", 0, 14 * 16],
      ["Stop", 1 << 9, 104.1 * 16],
      ["Stop", 1, 21.4 * 16],
      ["Stop", (1 << 9) | 1, 111.5 * 16],
      ["Stop", 0xc0800, 107.4 * 16],
      ["Stop", 0xc0401, 112.7 * 16],
    ] as const) {
      const { write, set, mcu, run } = bareStm32(profile, { busy: true })
      run(2e-3)
      set(RCC + 0x40, 1 << 28)
      write(PWR, cr)
      write(0xe000ed10, mode === "Stop" ? 4 : 0)
      mcu.cpu.pc = 0x08000200
      mcu.cpu.waitForEvent()
      mcu.cpu.eventRegister = true
      expect.soft(mcu.cpu.step() - 1, `${profile.name} ${mode} CR=0x${cr.toString(16)}, cycles before NOP`).toBe(Math.round(cycles))
    }
    const sleep = bareStm32(STM32F446RE)
    sleep.run(2e-3)
    sleep.set(RCC + 0x40, 1)
    sleep.write(0x4000002c, 0xffff)
    sleep.write(0x40000000, 1)
    sleep.run(10e-6)
    const count = sleep.read(0x40000024)
    expect.soft(count, "TIM2 clocked during Sleep").toBeGreaterThan(0)
    sleep.clear(RCC + 0x60, 1)
    sleep.run(10e-6)
    sleep.set(RCC + 0x60, 1)
    expect.soft(sleep.read(0x40000024), "TIM2LPEN held the count").toBe(count)
    const asleep = sleep.read(0x40000024)
    sleep.clear(RCC + 0x60, 1)
    sleep.enableIrq(28)
    sleep.pend(28)
    sleep.run(10e-6)
    sleep.set(RCC + 0x60, 1)
    const awake = sleep.read(0x40000024) - asleep
    expect.soft(awake, "TIM2 counts through the handler alone").toBeGreaterThan(0)
    expect.soft(awake, "and stops in the next Sleep").toBeLessThan(80)
    for (const [pdds, mode] of [[0, "stop"], [2, "standby"]] as const) {
      const { mcu, set, write, read, run, enableIrq, pend } = bareStm32(STM32F446RE)
      run(2e-3)
      enableIrq(28)
      pend(28)
      run(10e-6)
      set(RCC + 0x40, 1 << 28)
      write(PWR, pdds)
      set(0xe000edfc, 1 << 24)
      set(0xe0001000, 1)
      write(0xe000ed10, 4)
      mcu.cpu.waitForInterrupt()
      run(5e-3)
      expect.soft(mcu.powerMode, "WFI after an interrupt served earlier (RM0390 Tables 18, 19: no interrupt is pending)").toBe(mode)
      expect.soft(read(0xe0001004), `CYCCNT in ${mode}, all clocks of the 1.2 V domain stopped (RM0390 §5.3.5)`).toBeLessThan(1000)
    }
    const rtc = 0x40002800
    for (const [mode, control, regulator, wake] of [
      ["stop", 0x4403, 0, false],
      ["standby", 0x403, 0, false],
      ["standby", 0x4403, 0, true],
      ["standby", 0x4403, 0x200, false],
      ["standby", 0x4403, 0x300, true],
    ] as const) {
      const { mcu, set, write, read, run } = bareStm32(STM32F767ZI)
      set(RCC + 0x40, 1 << 28)
      write(PWR, 0x100 | (mode === "standby" ? 2 : 0))
      if (regulator) {
        write(PWR + 4, regulator)
        set(0x40013c00, 1 << 22)
        set(0x40013c08, 1 << 22)
      }
      expect.soft(read(PWR + 4) & 0x300, "BRE and EIWUP").toBe(regulator)
      set(RCC + 0x70, 1)
      set(RCC + 0x70, 0x8100)
      run(0.001)
      write(rtc + 0x24, 0xca)
      write(rtc + 0x24, 0x53)
      write(rtc + 0x14, 15)
      write(rtc + 8, control)
      write(0xe000ed10, 4)
      mcu.cpu.waitForInterrupt()
      run(0.005)
      expect.soft(read(rtc + 12) & 0x400, "WUTF").toBe(0x400)
      expect.soft(mcu.powerMode, `${mode}, RTC_CR=${control}, CSR1=${regulator}`).toBe(wake ? "run" : mode)
      expect.soft(mcu.lastReset, "RTC Standby exit").toBe(wake ? "standby" : null)
    }
    for (const [pin, flag, falling, us] of [["PC13", 8, false, 308], ["PA0", 1, true, 307]] as const) {
      const { set, write, pad, mcu, run, read } = bareStm32(STM32F767ZI, { busy: true })
      set(RCC + 0x40, 1 << 28)
      write(PWR, 2)
      write(PWR + 8, falling ? flag << 8 : 0)
      write(PWR + 12, flag << 8)
      write(0xe000ed10, 4)
      pad(pin, falling)
      mcu.cpu.waitForEvent()
      const before = mcu.cpu.cycles
      pad(pin, !falling)
      expect.soft(mcu.cpu.cycles - before, pin).toBe(us * 16)
      run(0.001)
      set(RCC + 0x40, 1 << 28)
      expect.soft(read(PWR + 12), `${pin} keeps only WUPF`).toBe(flag)
      write(PWR + 8, flag)
      write(PWR + 12, flag << 8)
      expect.soft(read(PWR + 12), `enable while ${pin} held`).toBe((flag << 8) | (falling ? 0 : flag))
    }
    for (const [volts, kept] of [[1.64, false], [1.65, true]] as const) {
      const { doc, place, wire } = builder(GRID)
      const chip = place("stm32f446re", 0, 0, { firmware: "backup.elf", firmwareData: registerScript([]).toString("base64") })
      const sw = place("switch", -10, 0)
      wire(place("supply", -20, 0, { voltage: "3.3 V" }), "V", sw, "1")
      for (const pin of ["VDD", "VDDA"]) wire(sw, "2", chip, pin)
      const gnd = place("ground", -10, 20)
      const battery = place("dc-source", -20, 8, { value: `${volts} V`, rint: "0 Ω" })
      wire(battery, "+", chip, "VBAT")
      wire(battery, "-", gnd, "GND")
      wire(chip, "VSS", gnd, "GND")
      const key = partKey(sw.id, "SW")
      doc.parts[key] = { on: true }
      const { loop, run } = started(doc)
      run(0.005)
      loop.setParts({ [key]: { on: false } })
      const cut = run(0.003)
      expect.soft(cut.mcus[chip.id].powered, "VDD down").toBe(false)
      expect.soft(cut.pinVoltage[pinKey(chip.id, "VBAT")], "actual VBAT").toBeNear(volts, 1e-12)
      loop.setParts({ [key]: { on: true } })
      expect.soft(run(0.005).mcus[chip.id].backupKept, `VBAT at ${volts} V`).toBe(kept)
      loop.dispose()
    }
    for (const [falling, us] of [[false, 308], [true, 307]] as const) {
      const { doc, place, wire } = builder(GRID)
      const image = registerScript([[RCC + 0x40, 1 << 28], [PWR, 2], [PWR + 8, falling ? 1 << 8 : 0], [PWR + 12, 1 << 8], [0xe000ed10, 4]])
      const chip = place("stm32f767zi", 0, 0, { firmware: "standby.elf", firmwareData: image.toString("base64") })
      const supply = place("supply", -10, 0, { voltage: "3.3 V" })
      const boot = place("switch", -10, 8)
      for (const pin of ["VDD", "VDDA"]) wire(supply, "V", chip, pin)
      wire(chip, "VSS", place("ground", -10, 20), "GND")
      wire(supply, "V", boot, "1")
      wire(boot, "2", chip, "BOOT0")
      const { loop, run } = started(doc)
      run(0.001)
      const mcu = coreOn(loop, chip.id)
      const wake = { port: 0, pin: 0 }
      mcu.setPad(wake, falling)
      mcu.cpu.waitForEvent()
      loop.setParts({ [partKey(boot.id, "SW")]: { on: true } })
      expect(run(0.001).mcus[chip.id].power.mode).toBe("standby")
      const before = mcu.cpu.cycles
      mcu.setPad(wake, !falling)
      expect.soft(mcu.cpu.cycles - before, falling ? "WKUP1 falling" : "WKUP1 rising").toBe(us * 16)
      expect(run(0.001).mcus[chip.id].lastReset).toBe("standby")
      expect.soft(mcu.cpu.scs.vtor, "BOOT_ADD1 on Standby exit").toBe(0x00100000)
      loop.dispose()
    }
  })

  it("checks IWDG reload and WWDG reset and interrupt conditions (RM0390 pp. 124, 630–641, DS10693 p. 106, RM0410 pp. 190, 207–208, 1110–1116, 1119–1122, DS11532 p. 140)", () => {
    const wwdg = 0x40002c00
    const chip = bareStm32(STM32F767ZI, { busy: true })
    chip.set(RCC + 0x40, 1 << 11)
    chip.run(0.001)
    expect.soft(chip.read(wwdg), "three 4096-cycle ticks with WDGA clear").toBe(0x7c)
    chip.write(wwdg, 0x80)
    chip.run(1e-6)
    expect.soft(chip.read(RCC + 0x74) & (1 << 30), "WWDGRSTF before another tick").toBe(1 << 30)
    const key = 0x40003000
    const f = bareStm32(STM32F446RE)
    f.run(2e-3)
    f.write(key, 0xcccc)
    f.write(key, 0x5555)
    f.write(key + 4, 7)
    f.write(key + 8, 1)
    f.write(key + 8, 3)
    expect.soft(f.read(key + 12), "PVU and RVU").toBe(3)
    f.run(0.0002)
    f.write(key, 0xaaaa)
    f.write(key + 4, 0)
    f.run(0.0002)
    expect.soft([f.read(key + 4), f.read(key + 8), f.read(key + 12)], "busy RLR and relocked PR").toEqual([7, 1, 0])
    f.run(0.015)
    expect.soft(f.mcu.lastReset, "two 8 ms ticks at /256").toBeNull()
    f.run(0.001)
    expect.soft(f.mcu.lastReset, "PR=7 also divides by 256").toBe("iwdg")
    f.set(RCC + 0x40, 1 << 11)
    f.run(0.0003)
    expect.soft([f.read(wwdg) < 0x7f, f.read(wwdg + 8)], "ticking with WDGA clear raises no EWIF above 0x40").toEqual([true, 0])
    f.write(wwdg, 0xc2)
    f.run(0.00026)
    expect.soft([f.read(wwdg) & 0x7f, f.read(wwdg + 8)], "no EWIF before the counter reaches 0x40 (RM0390 p. 637)").toEqual([0x41, 0])
    f.run(0.00026)
    expect.soft([f.read(wwdg + 8), f.pending(0)], "EWIF even with EWI disabled").toEqual([1, false])
    f.write(wwdg + 4, 0x27f)
    f.write(wwdg + 4, 0x7f)
    expect.soft([f.read(wwdg + 4), f.pending(0)], "EWI is set-only and sees EWIF").toEqual([0x27f, true])

    const stuck = [
      ["Stop", 4, "2.9.1, 2.9.2", (s: typeof f) => {
        s.write(0xe000ed10, 4)
        s.mcu.cpu.waitForInterrupt()
        expect.soft(s.mcu.powerMode, "guard").toBe("stop")
        s.run(0.001)
        s.mcu.cpu.sleeping = s.mcu.cpu.deep = false
      }],
      ["APB1 at 62.5 kHz, below 2 × 32 kHz", 8, "2.9.3, 2.9.4", (s: typeof f) => {
        s.write(RCC + 8, (0xd << 4) | (5 << 10))
        s.run(0.001)
      }],
    ] as const
    for (const [what, register, sections, disturb] of stuck) {
      const s = bareStm32(STM32F446RE)
      s.run(2e-3)
      s.write(key, 0x5555)
      s.write(key + register, 5)
      s.set(RCC + 0x74, 1)
      disturb(s)
      s.run(0.01)
      expect.soft(s.read(key + 12), `${what}: update flag never clears`).toBe(register / 4)
      expect.soft(s.reported().join(), what).toContain(`ES0298 ${sections}`)
      s.reset("system")
      expect.soft(s.read(key + 12), `${what}: a reset clears it`).toBe(0)
    }

    const cold = bareStm32(STM32F446RE)
    cold.write(key, 0x5555)
    cold.write(key + 8, 0xabc)
    cold.run(0.355)
    expect.soft([cold.read(key + 8), cold.read(key + 12), cold.read(RCC + 0x74) & 3], "no LSI, no update: RLR, SR, LSION and LSIRDY").toEqual([0xfff, 2, 0])
    cold.write(key, 0xcccc)
    cold.run(0.001)
    expect.soft([cold.read(key + 8), cold.read(key + 12), cold.read(RCC + 0x74) & 3], "started: the dog runs the LSI without LSION").toEqual([0xabc, 0, 2])

    const window = key + 0x10
    for (const [elapsed, reset] of [[0.0002, true], [0.0015, false]] as const) {
      const { write, read, run, clear } = bareStm32(STM32F767ZI)
      write(window, 8)
      expect.soft(read(window), "window locked and disabled at reset").toBe(0xfff)
      write(key, 0xcccc)
      clear(RCC + 0x74, 1)
      run(14e-6)
      expect.soft(read(RCC + 0x74) & 3, "LSI starting").toBe(1)
      run(2e-6)
      expect.soft(read(RCC + 0x74) & 3, "watchdog keeps LSI running").toBe(3)
      write(key, 0x5555)
      write(key + 8, 16)
      run(0.0002)
      write(window, 8)
      expect.soft(read(key + 12) & 4, "WVU during the window update").toBe(4)
      run(elapsed)
      expect.soft([read(window), read(key + 12)], "window in effect").toEqual([8, 0])
      write(key, 0xaaaa)
      run(0.001)
      expect.soft(!!(read(RCC + 0x74) & (1 << 29)), `IWDGRSTF after ${elapsed} s`).toBe(reset)
    }
  })

  it("has no over-drive in PWR below the F42x, and FMSSR and FISSR on the F411 alone (§5.4.1)", () => {
    const ODEN_ODSWEN_UDEN = (1 << 16) | (1 << 17) | (3 << 18)
    const CLEARS_ITSELF = 0xc
    each([
      { chips: F40X, written: 0x4000 | ODEN_ODSWEN_UDEN | (1 << 15) | (1 << 13), kept: 0x4000 },
      { chips: F401, written: 0xffffffff, kept: 0xefff },
      { chips: [STM32F411CE], written: 0xffffffff, kept: 0x30efff },
    ], ({ read, write }, { written, kept }, name) => {
      write(PWR, written)
      expect.soft(hex([read(PWR) & ~CLEARS_ITSELF]), `${name}: PWR_CR`).toEqual(hex([kept & ~CLEARS_ITSELF]))
      expect.soft(read(PWR + 4) & (3 << 16), `${name}: ODRDY, ODSWRDY`).toBe(0)
    })
  })

  it("has no PLLSAI below the F42x, and DCKCFGR with TIMPRE alone on the F401 and F411 (RM0383 §6.3.21)", () => {
    each([{ chips: F40X, timpre: false }, { chips: [...F401, STM32F411CE], timpre: true }], ({ mcu, read, write, set }, { timpre }, name) => {
      expect.soft(mcu.rcc.def(0x88), `${name}: PLLSAICFGR`).toBeUndefined()
      set(RCC, 1 << 28)
      expect.soft(read(RCC) & (3 << 28), `${name}: PLLSAION, PLLSAIRDY`).toBe(0)
      expect.soft(mcu.rcc.def(0x8c) !== undefined, `${name}: DCKCFGR`).toBe(timpre)
      write(RCC + 0x8c, 0xffffffff)
      expect.soft(read(RCC + 0x8c), `${name}: DCKCFGR bits`).toBe(timpre ? 1 << 24 : 0)
    })
  })

  it("clocks the F411's timers at HCLK with TIMPRE set and APB1 halved (RM0383 §6.2)", () => {
    const { mcu, write } = bareStm32(STM32F411CE)
    write(RCC + 0x08, 4 << 10)
    expect(mcu.rcc.clocks().timclk1).toBe(2 * mcu.rcc.clocks().pclk1)
    write(RCC + 0x8c, 1 << 24)
    expect(mcu.rcc.clocks().timclk1).toBe(mcu.rcc.clocks().hclk)
  })

  it("divides the PLLI2S input by its own PLLI2SM on the F411 and by PLLM on the F401 (§6.3.20)", () => {
    // 16 MHz HSI / 8 × 192 / 2 = 192 MHz, the 8 in the register each part uses and another number in the other.
    each([
      { chips: [STM32F411CE], pllm: 16, plli2sm: 8, kept: 8 },
      { chips: F401, pllm: 8, plli2sm: 63, kept: 0 },
    ], ({ mcu, read, write, set, run }, { pllm, plli2sm, kept }, name) => {
      write(RCC + 0x04, pllm | (192 << 6))
      write(RCC + 0x84, (2 << 28) | (192 << 6) | plli2sm)
      expect.soft(read(RCC + 0x84) & 0x3f, `${name}: PLLI2SCFGR bits 5:0`).toBe(kept)
      set(RCC, 1 << 26)
      run(1e-3)
      expect.soft(mcu.rcc.i2sHz(), name).toBe(192e6)
    })
  })

  it("latches F767 system breaks through SYSCFG (RM0410 pp. 79, 144, 194, 241–246, 316, 893, 922–923, 940, DS11532 p. 113, PM0253 pp. 195–197)", () => {
    each([
      { chips: F40X, pmc: 1 << 23 }, // MII_RMII_SEL, RM0090 §9.2.2
      { chips: [STM32F411CE], pmc: 1 << 16 }, // ADC1DC2, RM0383 §7.2.2
    ], ({ read, write }, { pmc }, name) => {
      write(SYSCFG, 0xffffffff)
      expect.soft(read(SYSCFG), `${name}: MEMRMP`).toBe(3)
      write(SYSCFG, 0)
      write(SYSCFG + 4, 0xffffffff)
      expect.soft(read(SYSCFG + 4), `${name}: PMC`).toBe(pmc)
    })
    const { mcu, set, write, read, run, reset, pending } = bareStm32(STM32F767ZI)
    const tim1 = 0x40010000
    const tim8 = 0x40010400
    const moe = 1 << 15
    const bke = 1 << 12
    const sbif = 1 << 13
    const bif = 1 << 7
    set(RCC + 0x44, (1 << 14) | 3)
    set(RCC + 0x40, 1 << 28)
    write(tim1 + 0x60, 0)
    write(tim1 + 0x44, moe | bke | (1 << 14))
    write(tim8 + 0x44, moe)
    write(PWR, 0xb0)
    mcu.setSupply(2.7)
    expect.soft(read(tim1 + 0x10), "PVD disconnected").toBe(0)
    write(SYSCFG + 0x1c, 5)
    write(SYSCFG + 0x1c, 0)
    write(PWR, 0)
    expect.soft([read(SYSCFG + 0x1c), read(PWR) & 0xf0], "sticky CLL and PVDL protect PVDE and PLS").toEqual([5, 0xb0])
    write(tim1 + 0x10, 0)
    write(tim1 + 0x14, 1)
    expect.soft([read(tim1 + 0x10) & (sbif | bif), read(tim1 + 0x44) & moe], "active PVD holds the break").toEqual([sbif | bif, 0])
    expect.soft([read(tim8 + 0x10), read(tim8 + 0x44) & moe], "SBIF precedes the BKE gate").toEqual([sbif, moe])
    write(tim8 + 0x0c, 1 << 7)
    expect.soft(pending(43), "BIE sees the pending TIM8 system break").toBe(true)
    mcu.setSupply(3.3)
    write(tim1 + 0x14, 1)
    expect.soft(read(tim1 + 0x44) & moe, "SBIF must clear before PWM restarts").toBe(0)
    write(tim1 + 0x10, 0)
    write(tim1 + 0x14, 1)
    expect.soft(read(tim1 + 0x44) & moe, "AOE restores PWM after PVD clears").toBe(moe)
    write(0xe000ed08, 0x30000000)
    write(0xe000ed04, 1 << 28)
    run(1e-5)
    expect.soft(mcu.cpu.halted?.reason, "unmapped HardFault vector").toBe("lockup")
    expect.soft([read(tim1 + 0x10) & (sbif | bif), read(tim1 + 0x44) & moe], "CLL breaks TIM1").toEqual([sbif | bif, 0])
    reset("system")
    set(RCC + 0x44, 1 << 14)
    expect.soft(read(SYSCFG + 0x1c), "system reset releases the lock").toBe(0)
  })

  it.each([
    { name: "TIM1", line: "BKIN", base: 0x40010000, gate: 0, irq: 24, gpio: 0x40021000, pin: 15, af: 1, select: 0x60, enable: 1 << 12, flag: 1 << 7 },
    { name: "TIM8", line: "BKIN2", base: 0x40010400, gate: 1, irq: 43, gpio: 0x40020000, pin: 8, af: 3, select: 0x64, enable: 1 << 24, flag: 1 << 8 },
  ])("gates, inverts and locks F767 $name $line (RM0410 pp. 78–79, 194, 231–236, 316, 893, 922–923, 940–947, DS11532 pp. 89, 95)", ({ name, base, gate, irq, gpio, pin, af, select, enable, flag }) => {
    const { write, read, set, pending, reported } = bareStm32(STM32F767ZI)
    const moe = 1 << 15
    set(RCC + 0x30, 0x11)
    set(RCC + 0x44, 1 << gate)
    write(gpio + 0x24, af << (4 * (pin - 8)))
    write(gpio, 2 << (2 * pin))
    expect.soft([read(base + 0x60), read(base + 0x64)], "pad sources after reset").toEqual([1, 1])
    write(base + select, 0)
    write(base + 0x0c, 1 << 7)
    write(base + 0x44, moe | enable | (enable << 1))
    write(gpio + 0x0c, 1 << (2 * pin))
    expect.soft(read(base + 0x44) & moe, "disabled input").toBe(moe)
    write(base + select, 0xffffffff)
    expect.soft(reported(), "DFSDM has no break signal").toContain(`${name} DFSDM1 break input`)
    expect.soft(read(base + 0x44) & moe, "high after inversion").toBe(moe)
    write(gpio + 0x0c, 2 << (2 * pin))
    expect.soft([read(base + 0x10), read(base + 0x44) & moe, pending(irq)], "active low break").toEqual([flag, 0, true])
    set(RCC + 0x24, 1 << gate)
    write(RCC + 0x24, 0)
    write(base + select, 0xffffffff)
    write(base + 0x44, 1 << 8)
    write(base + select, 0)
    expect.soft(read(base + select), "LOCK level 1 protects all three fields").toBe(0x301)
  })

  it("masks the F446 APB registers and resets them through RCC (RM0390 pp. 58–59, 139–150, 378–392, 469–470, 484–509, 548–570, 592–617, 624–629, 762–773, RM0383 pp. 364–365, DS10693 p. 58)", () => {
    const { mcu, read, write, set } = bareStm32(STM32F446RE)
    const blocks: [string, number, number, number, [offset: number, input: number, masked: number, reset?: number][]][] = [
      ["TIM1", 0x40010000, 2, 0, [[0x20, 0xffff, 0x3fff], [0x2c, 0, 0, 0xffff]]],
      ["TIM2", 0x40000000, 1, 0, [[0x0c, 0xffff, 0x5f5f], [0x20, 0xffff, 0xbbbb], [0x18, 0x303, 0], [0x2c, 0, 0, 0xffffffff], [0x50, 0xffff, 0xc00]]],
      ["TIM3", 0x40000400, 1, 1, [[0x2c, 0, 0, 0xffff], [0x30, 0xff, 0], [0x50, 0xffff, 0]]],
      ["TIM5", 0x40000c00, 1, 3, [[0x2c, 0, 0, 0xffffffff]]],
      ["TIM6", 0x40001000, 1, 4, [[0x04, 0xffff, 0x70], [0x0c, 0xffff, 0x101], [0x2c, 0, 0, 0xffff], [0x34, 1, 0]]],
      ["TIM9", 0x40014000, 2, 16, [[0x04, 0xffff, 0], [0x0c, 0xffff, 0x47], [0x18, 0x8180, 0x8100], [0x20, 0xffff, 0xbb], [0x2c, 0, 0, 0xffff], [0x3c, 1, 0]]],
      ["TIM11", 0x40014800, 2, 18, [[0x00, 0x78, 0], [0x08, 7, 0], [0x0c, 0xffff, 3], [0x2c, 0, 0, 0xffff], [0x50, 0xffff, 3]]],
      ["I2C2", 0x40005800, 1, 22, [[0, 0x4005, 1], [4, 0xffff, 0x1f3f], [8, 0xffff, 0xc3ff]]],
      ["ADC1", 0x40012000, 2, 8, [[8, 0x0f800000, 0x0f000000], [0x304, 0xff00, 0xef00]]],
    ]
    for (const [name, base, apb, bit, fields] of blocks) {
      const enable = RCC + (apb === 1 ? 0x40 : 0x44)
      const values = () => fields.map(([offset]) => read(base + offset))
      set(enable, 1 << bit)
      for (const [offset, input] of fields) write(base + offset, input)
      expect.soft(hex(values()), `${name} writable fields`).toEqual(hex(fields.map(([, , masked]) => masked)))
      write(enable - 0x20, 1 << bit)
      write(enable - 0x20, 0)
      expect.soft(values(), `${name} after reset`).toEqual(fields.map(([, , , reset = 0]) => reset))
    }
    const [adcCr2, otgAhbConfig] = [0x40012008, 0x50000008]
    set(RCC + 0x34, 1 << 7)
    write(adcCr2, 1)
    write(otgAhbConfig, 1)
    for (const reset of [RCC + 0x14, RCC + 0x20, RCC + 0x24]) {
      write(reset, 1)
      write(reset, 0)
    }
    expect.soft([read(adcCr2), read(otgAhbConfig)], "resets of other blocks leave ADC1 and OTG FS alone").toEqual([1, 1])
    const tim1 = mcu.tim.find((t) => t.name === "TIM1")!
    set(RCC + 0x30, 1)
    write(0x40020000, 2 << 12)
    write(0x40020020, 1 << 24)
    write(0x40010044, 0x9000)
    expect.soft(read(0x40010010) & 128, "BKE waits one APB clock").toBe(0)
    tim1.tick(1)
    write(0x40010010, 0)
    expect.soft(read(0x40010010) & 128, "active break holds BIF").toBe(128)
    set(RCC + 0x40, 1 << 11)
    const narrow = [0x40005804, 0x40002c04, 0x4001300c].map((addr) => {
      set(RCC + 0x44, 1 << 12)
      const before = mcu.unmodelled.summary().length
      mcu.bus.write16(addr, 0)
      const halfword = mcu.unmodelled.summary().length - before
      mcu.bus.write8(addr, 0)
      return [halfword, mcu.unmodelled.summary().length - before - halfword]
    })
    expect.soft(narrow, "reports for a halfword and a byte: I2C2, WWDG, SPI1_DR").toEqual([[0, 1], [0, 1], [0, 0]])
    mcu.bus.write16(0x4000002c, 1)
    expect.soft(read(0x4000002c), "the bridge duplicates a halfword (RM0390 p. 55)").toBe(0x00010001)
  })

  it("captures a PWM input two clocks short on the F446: the edge resets the counter late (RM0390 pp. 528, 539)", () => {
    const { mcu, read, write, set, run } = bareStm32(STM32F446RE)
    const TIM5 = 0x40000c00, PA0 = parsePad("PA0")!
    set(RCC + 0x30, 1)
    set(RCC + 0x40, 1 << 3)
    run(1e-6)
    write(0x40020020, 2)
    set(0x40020000, 2)
    write(TIM5 + 0x18, 0x0201)
    write(TIM5 + 0x20, 0x31)
    write(TIM5 + 0x08, 0x54)
    write(TIM5, 1)
    const start = mcu.time + 1e-4
    for (let k = 0; k < 4; k++) {
      mcu.setPadAt(PA0, true, start + k * 1e-3)
      mcu.setPadAt(PA0, false, start + (k + 0.25) * 1e-3)
    }
    run(4e-3)
    expect.soft(read(TIM5 + 0x34), "CCR1 at 16 MHz, 1 kHz").toBe(15998)
    expect.soft(read(TIM5 + 0x38), "CCR2 at 25 %").toBe(3998)
  })

  it("implements I2C_FLTR where fitted (RM0383 §18.6.10, RM0090 §27.6.10, RM0390 pp. 146, 772)", () => {
    each([{ chips: F40X, mask: 0 }, { chips: [STM32F411CE, STM32F446RE], mask: 0x1f }], ({ read, write, set }, { mask }, name) => {
      set(RCC + 0x40, 1 << 21)
      write(0x40005424, 0xffff)
      expect.soft(read(0x40005424), name).toBe(mask)
    })
  })

  it("puts the temperature sensor and the divided VBAT on the line's own ADC1 channels", () => {
    const TSVREFE = 1 << 23
    const VBATE = 1 << 22
    each([
      { chips: F40X, on: TSVREFE, channel: 16, volts: 0.76, tolerance: 0.036 }, // V25, DS8626 Table 69
      { chips: F40X, on: VBATE, channel: 18, volts: 3.0 / 2, tolerance: 0.032 }, // RM0090 §13.11, DS8626 Table 71
      { chips: [STM32F411CE], on: TSVREFE, channel: 18, volts: 0.76, tolerance: 0.036 }, // RM0383 §11.9, V25 of DS10314
      { chips: [STM32F411CE], on: TSVREFE | VBATE, channel: 18, volts: 3.0 / 4, tolerance: 0.024 }, // VBAT first, RM0383 §11.10
      { chips: [STM32F411CE], on: VBATE, channel: 18, volts: 3.0 / 4, tolerance: 0.024 }, // RM0383 §11.10
    ], ({ mcu, read, write, run }, { on, channel, volts, tolerance }, name) => {
      write(ADC_CCR, on)
      mcu.setBattery(3.0)
      write(ADC1 + 0x0c, 7 << ((channel % 10) * 3))
      write(ADC1 + 0x34, channel)
      write(ADC1 + 0x08, 1)
      write(ADC1 + 0x08, 1 | (1 << 30))
      run(2e-4)
      expect.soft((read(ADC1 + 0x4c) / 4095) * 3.3, `${name}: IN${channel}, volts`).toBeNear(volts, tolerance)
    })
  })
})

describe("STM32 DMA request tables", () => {
  it("keeps RXNE set during a byte DMA transmit on USART2 (RM0390 pp. 55, 204, 809–815)", () => {
    for (const [profile, leftAfterDrRead] of [[STM32F429ZI, 2], [STM32F446RE, 1]] as const) {
      const { pad, set, write, read, run } = bareStm32(profile)
      run(2e-3)
      const usart = 0x40004400
      const stream = 0x400260a0
      set(RCC + 0x30, 1 << 21)
      set(RCC + 0x40, 1 << 17)
      write(usart + 8, 160)
      write(usart + 12, 0x200c)
      set(RCC + 0x30, 1)
      pad("PA3", true)
      write(0x40020020, 7 << 12)
      set(0x40020000, 2 << 6)
      run(1e-3)
      const receive = () => {
        for (const bit of [0, 1, 0, 1, 0, 0, 1, 0, 1, 1]) {
          pad("PA3", !!bit)
          run(10e-6)
        }
      }
      receive()
      write(usart + 20, 1 << 7)
      write(stream + 4, 1)
      write(stream + 8, usart + 4)
      write(stream + 12, 0x20000000)
      write(stream, (4 << 25) | (1 << 6) | 1)
      run(10e-6)
      expect.soft(read(stream + 4), "DMA1 stream 6 sent its byte").toBe(0)
      expect.soft([read(usart) & 32, read(usart + 4)], "received byte still available").toEqual([32, 0xa5])

      // The request outlives a CPU read of DR: github.com/uliano/brio docs/stm32f4/dma.md "A clear ahead of a beat", measured on a NUCLEO-F446RE.
      const receiver = 0x40026088
      const startReceiver = () => {
        write(receiver, 0)
        write(0x4002600c, 0x3f << 6)
        write(receiver + 4, 2)
        write(receiver + 8, usart + 4)
        write(receiver + 12, 0x20000010)
        write(receiver, (4 << 25) | (1 << 10) | 1)
        run(10e-6)
        return read(receiver + 4)
      }
      write(usart + 20, 1 << 6)
      receive()
      read(usart + 4)
      expect.soft(startReceiver(), `${profile.name}: items left once DR was read over a stopped stream`).toBe(leftAfterDrRead)
      write(receiver, 0)
      receive()
      write(usart + 20, 0)
      read(usart + 4)
      write(usart + 20, 1 << 6)
      expect.soft(startReceiver(), `${profile.name}: DMAR lowered before the read`).toBe(2)
    }
  })

  it("checks DMA ports and SPI TX routing (RM0410 pp. 72, 75, 77, 252–253, 268, 271, 273, 1348–1352, RM0390 pp. 54–55, 204)", () => {
    const spi2 = 0x40003800
    const spi4 = 0x40013400
    for (const [dma, stream, channel, spi, left, memory = 0x20000000, error = 0, profile = STM32F767ZI] of [
      [0x40026000, 4, 0, spi2, 0, 0x2001c000, 0, STM32F446RE],
      [0x40026000, 4, 0, spi2, 1, 0x40020014, 8, STM32F446RE],
      [0x40026400, 1, 4, spi4, 0, 0x20000000, 0, STM32F446RE],
      [0x40026000, 4, 0, spi2, 0],
      [0x40026000, 4, 0, spi2, 1, 0x40020014, 8],
      [0x40026000, 4, 8, spi2, 1],
      [0x40026000, 6, 9, spi2, 0],
      [0x40026400, 2, 9, spi4, 0],
      [0x40026400, 1, 12, spi4, 1],
    ] as const) {
      const { read, write, run, set } = bareStm32(profile)
      run(2e-3)
      const cr = dma + 0x10 + stream * 0x18
      set(RCC + 0x30, (1 << 21) | (1 << 22))
      set(RCC + 0x40, 1 << 14)
      set(RCC + 0x44, 1 << 13)
      write(spi + 4, (7 << 8) | 2)
      write(spi, (1 << 9) | (1 << 8) | (1 << 6) | (1 << 2))
      write(cr + 4, 1)
      write(cr + 8, spi + 12)
      write(cr + 12, memory)
      write(cr, (channel << 25) | (1 << 6) | 1)
      run(1e-5)
      expect.soft(read(dma + 4) & 8, "TEIF4 for GPIO on the DMA1 memory port").toBe(error)
      expect.soft([read(cr) >>> 25, read(cr + 4)], `DMA 0x${dma.toString(16)} stream ${stream} channel ${channel}`).toEqual([channel, left])
    }
  })

  it("arbitrates F446 DMA2 copies and protects live streams (RM0390 pp. 55, 187, 204–208, 217, 221–230, 489–493)", () => {
    const { mcu, write, read, run, set, pending } = bareStm32(STM32F446RE)
    run(2e-3)
    const dma = 0x40026400
    const first = dma + 16
    const second = first + 24
    const src = 0x20000000
    const dest = 0x2001c000
    write(first + 4, 99)
    set(RCC + 0x30, 1 << 22)
    expect.soft(read(first + 4), "AHB1 gate").toBe(0)
    write(src, 0x11223344)
    write(src + 4, 0xabcd)
    for (const [stream, priority, offset] of [[first, 0, 0], [second, 3, 4]]) {
      write(stream + 4, 1)
      write(stream + 8, src + offset)
      write(stream + 12, dest)
      write(stream, (priority << 16) | 0x51a1)
      write(stream + 4, 2)
      write(stream + 8, 0)
      expect.soft([read(stream + 4), read(stream + 8), read(stream) & 0x120, read(stream + 20) & 4], "M2M fields").toEqual([1, src + offset, 0, 4])
    }
    run(10e-6)
    expect.soft(read(dest), "lower priority writes last").toBe(0x11223344)
    set(first, 1 << 4)
    expect.soft(pending(56), "late TCIE").toBe(true)

    // github.com/uliano/brio docs/stm32f4/dma.md: SxCR read back in the instruction after EN hangs every second copy on a NUCLEO-F446RE.
    const strR0R1 = 0x6008, ldrR2R1 = 0x680a, nop = 0xbf00
    const readsBack = [[strR0R1, nop, ldrR2R1], [strR0R1, ldrR2R1]].map((code) => {
      const chip = bareStm32(STM32F446RE)
      chip.set(RCC + 0x30, 1 << 22)
      chip.write(first + 4, 8)
      chip.write(first + 8, src)
      chip.write(first + 12, dest)
      code.forEach((half, i) => chip.mcu.bus.write16(0x20001000 + 2 * i, half))
      chip.mcu.cpu.r[0] = 0x5681
      chip.mcu.cpu.r[1] = first
      chip.mcu.cpu.sleeping = false
      chip.mcu.cpu.pc = 0x20001000
      for (let i = 0; i < code.length; i++) chip.mcu.cpu.step()
      return chip.reported().filter((what) => what.includes("S0CR read in the instruction after EN")).length
    })
    expect.soft(readsBack, "reported when read back at once, not one instruction later").toEqual([0, 1])
    const packs = [[1, 1], [0, 1]].map(([peripheralSize, memorySize]) => {
      const chip = bareStm32(STM32F446RE)
      chip.set(RCC + 0x30, 1 << 22)
      chip.write(first + 4, 4)
      chip.write(first + 8, src)
      chip.write(first + 12, dest)
      chip.write(first + 20, 7)
      chip.write(first, (memorySize << 13) | (peripheralSize << 11) | (2 << 6) | 1)
      return chip.reported().some((what) => what.includes("FIFO packing"))
    })
    expect.soft(packs, "packing reported only when PSIZE and MSIZE differ (RM0390 p. 211)").toEqual([false, true])
    const timerStream = dma + 0x88
    const odr = 0x40020014
    set(RCC + 0x30, 1)
    set(RCC + 0x44, 1)
    write(timerStream + 4, 1)
    write(timerStream + 8, odr)
    write(timerStream + 12, src)
    write(timerStream, (6 << 25) | (2 << 13) | (1 << 15) | (3 << 21) | 0x41)
    expect.soft(read(timerStream), "direct mode forces single byte transfers").toBe((6 << 25) | 0x41)
    write(src, 0x99)
    write(0x4001000c, 1 << 8)
    write(0x40010014, 1)
    run(1e-6)
    expect.soft(read(odr), "TIM1 update sends the byte prefetched on enable").toBe(0x44)
    set(RCC + 0x10, 1 << 22)
    write(RCC + 0x10, 0)
    mcu.bus.write16(first + 4, 1)
    expect.soft([read(first), read(first + 4), read(first + 20), read(dma)], "reset and word-only access").toEqual([0, 0, 0x21, 0])
  })

  it("maps the F411's DMA requests as RM0383 Tables 27 and 28", () => {
    expect(F411_DMA1_REQUESTS[0][0]).toBe("SPI3_RX")
    expect(F411_DMA1_REQUESTS[6][4]).toBe("USART2_TX")
    expect(F411_DMA1_REQUESTS[7][6]).toBe("USART2_RX")
    expect(F411_DMA2_REQUESTS[3][2]).toBe("SPI5_RX")
    expect(F411_DMA2_REQUESTS[7][4]).toBe("USART1_TX")
    expect(F411_DMA2_REQUESTS[6][0]).toBe("TIM1_CH1/TIM1_CH2/TIM1_CH3")
    expect([F411_DMA1_REQUESTS, F411_DMA2_REQUESTS].flat(2).filter((s) => /USART3|UART[45]|TIM[678]_|DAC|DCMI|CRYP|HASH|SPI6/.test(s))).toEqual([])
  })

  it("leaves nine of those requests out on the F401 (RM0368 Tables 28 and 29)", () => {
    const gone: string[] = []
    for (const [n, f411, f401] of [[1, F411_DMA1_REQUESTS, F401_DMA1_REQUESTS], [2, F411_DMA2_REQUESTS, F401_DMA2_REQUESTS]] as const)
      f411.forEach((stream, s) => stream.forEach((source, c) => source !== f401[s][c] && gone.push(`DMA${n} S${s} ch${c} ${source}→${f401[s][c] || "–"}`)))
    expect(gone).toEqual([
      "DMA1 S1 ch0 I2C1_TX→–", "DMA1 S7 ch6 USART2_RX→–", "DMA2 S2 ch2 SPI1_TX→–", "DMA2 S3 ch2 SPI5_RX→–", "DMA2 S4 ch2 SPI5_TX→–",
      "DMA2 S4 ch4 SPI4_RX→–", "DMA2 S5 ch5 SPI5_TX→–", "DMA2 S5 ch7 SPI5_RX→–", "DMA2 S6 ch7 SPI5_TX→–",
    ])
  })

  it("reserves the F411's TIM8 trigger codes of the ADC (RM0383 §11.12.3)", () => {
    const { regularTriggers, injectedTriggers } = STM32F411CE.adc
    expect([13, 14].map((code) => regularTriggers[code])).toEqual([null, null])
    expect([12, 13, 14].map((code) => injectedTriggers[code])).toEqual([null, null, null])
  })
})
