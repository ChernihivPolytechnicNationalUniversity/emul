import { describe, expect, it } from "vitest"
import { STM32F405RG } from "@/mcu/chip"
import { Spi, SPI_SPECS } from "@/mcu/periph/spi"

const CR1 = 0x00, DR = 0x0c
const MASTER = 0x0344 // SSM, SSI, SPE, MSTR, PCLK / 2, mode 0
const HCLK = 100e6

describe("SPI master edges", () => {
  it("let the slave answer each one, however long the instruction that made them", () => {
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
  })
})
