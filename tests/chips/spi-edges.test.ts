import { describe, expect, it } from "vitest"
import { STM32F405RG } from "@/mcu/chip"
import { Spi, SPI_SPECS } from "@/mcu/periph/spi"

const CR1 = 0x00, DR = 0x0c
const MASTER = 0x0344 // SSM, SSI, SPE, MSTR, PCLK / 2, mode 0
const HCLK = 100e6

describe("SPI master edges", () => {
  it("time SCK and hardware NSS across frames (RM0410 pp. 1323, 1350)", () => {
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
})
