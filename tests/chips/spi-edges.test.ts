import { describe, expect, it } from "vitest"
import { STM32F405RG, STM32F446RE } from "@/mcu/chip"
import { bareStm32 } from "../lib/bare-stm32"
import { Spi, SPI_SPECS } from "@/mcu/periph/spi"
import { parsePad } from "@/mcu/stm32f429"

const CR1 = 0x00, DR = 0x0c
const MASTER = 0x0344 // SSM, SSI, SPE, MSTR, PCLK / 2, mode 0
const HCLK = 100e6

describe("SPI master edges", () => {
  it("time SCK and hardware NSS across frames (RM0410 pp. 1323, 1350, RM0390 pp. 149, 837, 843, 865–869)", () => {
    const spi = new Spi(SPI_SPECS[0], STM32F405RG.spi)
    spi.setClock(HCLK, HCLK)
    spi.write(CR1, MASTER, 4)
    const reply = 0x5a
    let bit = 0
    let clock = 0
    const edges: number[] = []
    const answer = () => spi.pinEdge("MISO", ((reply << bit) & 0x80) !== 0)
    spi.onOut = (line, level, lag) => {
      if (line !== "SCK") return
      edges.push(clock - lag * HCLK)
      if (level === false) bit++
    }
    answer()
    spi.write(DR, 0xa5, 4)
    // The bus settles between two calls, as it does between two turns of the core.
    for (let i = 0; i < 40 && edges.length < 16; i++) {
      const before = edges.length
      clock += 3
      spi.tick(3)
      expect(edges.length - before, `${i}`).toBeLessThanOrEqual(1)
      answer()
    }
    expect(edges).toHaveLength(16)
    // One edge a cycle as the clock has it, however late the core looked.
    for (let i = 1; i < 16; i++) expect(edges[i] - edges[i - 1], `${i}`).toBeCloseTo(1, 6)
    expect(spi.read(DR, 4)).toBe(reply)

    for (const [index, gate] of [[0, 12], [3, 13]]) {
      const { mcu, set } = bareStm32(STM32F446RE)
      set(0x40023844, 1 << gate)
      const port = mcu.spi[index]
      port.write(0, 0x44, 4)
      port.pinEdge("NSS", false)
      port.write(0, 0x44, 4)
      expect.soft(port.read(0, 4) & 0x44, "MODF holds MSTR and SPE clear").toBe(0)
      port.pinEdge("NSS", true)
      port.write(8, 0, 4)
      port.write(0, 0x44, 4)
      expect.soft(port.read(8, 4) & 32, "SR write arms recovery").toBe(0)
      expect.soft(port.read(0, 4) & 0x44, "master restored").toBe(0x44)
    }

    const SR = 8, RXNE = 1, TXE = 2, BSY = 128
    for (const [cpha, edgeOfLastSample] of [[0, 15], [1, 16]]) {
      const port = new Spi(SPI_SPECS[0], "v1", true)
      port.setClock(HCLK, HCLK)
      let sck = 0
      port.onOut = (line, level) => {
        if (line === "SCK" && level !== null) sck++
      }
      port.write(CR1, MASTER | cpha, 4)
      sck = 0
      port.pinEdge("MISO", true)
      port.write(DR, 0, 4)
      const flags: number[] = []
      while (sck < 16) {
        port.tick(1)
        flags[sck] = port.read(SR, 4) & (RXNE | BSY)
      }
      expect.soft([edgeOfLastSample - 1, edgeOfLastSample, 16].map((edge) => flags[edge]), `master, CPHA=${cpha}: RXNE and BSY at the last sampling edge (RM0390 p. 837)`).toEqual([BSY, RXNE, RXNE])
      expect.soft(port.read(DR, 4), `master, CPHA=${cpha}: the word is whole`).toBe(0xff)

      const slave = new Spi(SPI_SPECS[0], "v1", true)
      const miso: (boolean | null)[] = []
      slave.onOut = (line, level) => {
        if (line === "MISO") miso.push(level)
      }
      slave.write(CR1, 0x40 | cpha, 4)
      slave.write(DR, 0x7f, 4)
      expect.soft(slave.read(SR, 4) & TXE, `slave, CPHA=${cpha}: the word waits in the buffer for the first bit (RM0390 p. 837)`).toBe(0)
      slave.write(DR, 0xa5, 4)
      slave.pinEdge("NSS", false)
      const answer: number[] = []
      const at: number[] = []
      for (let edge = 1; edge <= 16; edge++) {
        if (edge % 2 === (cpha ? 0 : 1)) answer.push(Number(miso.at(-1)))
        slave.pinEdge("SCK", edge % 2 === 1)
        at[edge] = slave.read(SR, 4) & (TXE | RXNE)
      }
      expect.soft([at[1], at[edgeOfLastSample - 1], at[edgeOfLastSample]], `slave, CPHA=${cpha}: TXE from the first bit, RXNE at the last sample`).toEqual([TXE, TXE, TXE | RXNE])
      expect.soft(parseInt(answer.join(""), 2), `slave, CPHA=${cpha}: a word written over a full buffer replaces it`).toBe(0xa5)
    }

    const errata = bareStm32(STM32F446RE)
    errata.set(0x40023830, 1)
    errata.set(0x40023844, 1 << 12)
    errata.write(0x40020000, 0xa8000800)
    errata.write(0x40020020, 5 << 20)
    const lateSck = () => errata.mcu.clockStatus().problems.join()
    errata.write(0x40013000, 0x344)
    expect.soft(lateSck(), "16 MHz APB2 at the lowest OSPEEDR").not.toContain("ES0298 2.14.5")
    errata.write(0x4001300c, 1)
    errata.write(0x4001300c, 2)
    errata.write(0x40013000, 0x304)
    expect.soft(errata.reported().join(), "SPE cleared with TXE low").toContain("ES0298 2.14.1")
    errata.write(0x40013000, 0x700)
    errata.write(0x40013000, 0x704)
    expect.soft(errata.reported().join(), "MSTR set on a receive-only slave").toContain("ES0298 2.14.2")
    // ES0298 p. 29 Table 5, SPI column.
    for (const [speed, maxMHz] of [25, 75, 84, 84].entries()) {
      const port = new Spi(SPI_SPECS[0], "v1", true)
      port.write(CR1, 0x344, 4)
      expect.soft([maxMHz, maxMHz + 1].map((mhz) => !!port.lateSckFeedback(speed, mhz * 1e6)), `OSPEEDR ${speed}`).toEqual([false, true])
    }

    for (const phase of [0, 1]) {
      const master = new Spi(SPI_SPECS[0], "v2")
      master.setClock(HCLK, HCLK)
      const nss: [number, boolean | null][] = []
      let cycle = 0
      master.onOut = (line, high) => {
        if (line === "NSS") nss.push([cycle, high])
      }
      master.write(4, 0x70c, 4)
      master.write(CR1, 0x44 | phase, 4)
      master.write(DR, 0x1234, 2)
      for (cycle = 1; cycle <= 40; cycle++) master.tick(1)
      expect.soft(nss, `CPHA=${phase}, packed bytes, SCK = HCLK/2`).toEqual(phase ? [[0, false]] : [[0, true], [0, false], [16, true], [18, false], [34, true]])
    }
  })

  it.each([STM32F405RG, STM32F446RE])("reads back every byte through a MOSI–MISO jumper at PCLK / 2, polled, on the $name", (chip) => {
    // str r1,[r0,#12]; wait: ldr r2,[r0,#8]; lsls r2,#31; beq wait; ldr r2,[r0,#12]; strb r2,[r3,r1]; adds r1,#1; lsrs r2,r1,#8; beq start; b .
    const sweep = [0x60c1, 0x6882, 0x07d2, 0xd0fc, 0x68c2, 0x545a, 0x3101, 0x0a0a, 0xd0f6, 0xe7fe]
    const CODE = 0x20000000, RECEIVED = 0x20001000, SPI1 = 0x40013000, GPIOA = 0x40020000
    const MISO = parsePad("PA6")!
    for (const mode of [0, 1, 2, 3]) {
      const { mcu, write, set } = bareStm32(chip, { busy: true })
      mcu.run(2e-3)
      mcu.yieldOnOutput = true
      set(0x40023830, 1)
      set(0x40023844, 1 << 12)
      mcu.run(1e-6)
      write(GPIOA + 0x20, 0x55500000)
      set(GPIOA, 0xa800)
      write(SPI1, MASTER | mode)
      sweep.forEach((half, i) => mcu.bus.write(CODE + 2 * i, half, 2))
      mcu.cpu.r[0] = SPI1
      mcu.cpu.r[1] = 0
      mcu.cpu.r[3] = RECEIVED
      mcu.cpu.pc = CODE
      const end = mcu.time + 1e-3
      while (mcu.time < end && mcu.runUntil(end)) {
        for (const { pad, level, time } of mcu.digitalOut.splice(0)) if (pad.port === 0 && pad.pin === 7) mcu.setPadAt(MISO, level === true, time)
      }
      const received = Array.from({ length: 256 }, (_, i) => mcu.bus.read(RECEIVED + i, 1))
      expect.soft(received.filter((byte, i) => byte !== i), `mode ${mode}: bytes that came back wrong`).toEqual([])
    }
  })
})
