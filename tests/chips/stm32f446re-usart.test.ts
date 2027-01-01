import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { STM32F446RE } from "@/mcu/chip"
import { encodeFrame, frameSeconds, parseFormatName, uartFormat, UartReceiver } from "@/sim/uart-frame"
import { FIRMWARE, patchWord } from "../lib/firmware"
import { WiredCore } from "../lib/wired-core"

const elf = "nucleo-f446re-calculator.U1.elf"
const image = readFileSync(join(FIRMWARE, "prebuilt", elf))
const raw = patchWord(image, "rawEcho", 1)
const SR = 0x40004400, DR = SR + 4, BRR = SR + 8, CR1 = SR + 12, CR2 = SR + 16, CR3 = SR + 20
const ISER1 = 0xe000e104, ICER1 = 0xe000e184
const IRQ38 = 1 << 6
const T = 391 / 45e6
const F = 10 * T
const normal = uartFormat(45e6 / 391)
const even = uartFormat(45e6 / 391, { parity: "even" })

function wire(phase = "P", program = raw) {
  const core = new WiredCore(elf, { chip: STM32F446RE, image: program, watch: ["PA2"] })
  core.mcu.setClockSources({ hz: 8e6, kind: "clock", startup: 0 }, null)
  core.drive("PC13", true, 0)
  core.drive("PA3", true, 0)
  core.run(phase === "P" ? 1.09 : 0.09)
  const read = (address: number) => core.mcu.bus.read32(address) >>> 0
  const write = (address: number, value: number) => core.mcu.bus.write32(address, value)
  function configure(cr1 = 0x202c, cr2 = 0, cr3 = 0, brr = 0x187) {
    write(CR1, 0)
    write(CR2, cr2)
    write(CR3, cr3)
    write(BRR, brr)
    write(CR1, cr1)
  }
  function send(words: number[], format = normal) {
    let at = core.time
    for (const word of words) {
      for (const edge of encodeFrame(word, at, format)) core.drive("PA3", edge.level, edge.time)
      at += frameSeconds(format)
    }
    core.runUntil(at)
  }
  function listen(format = normal) {
    const receiver = new UartReceiver(format)
    for (const edge of core.edges("PA2").splice(0)) receiver.edge(edge)
    receiver.poll(core.time)
    return receiver.words.map(w => w.framingError ? "FE" : w.parityError ? "PE" : w.value)
  }
  const errors = () => ["parityErrors", "framingErrors", "noiseErrors", "overruns"].map(name => core.word(name))
  return { core, read, write, configure, send, listen, errors }
}

type Wire = ReturnType<typeof wire>
type Probe = { name: string; phase?: string; program?: Buffer; run: (port: Wire) => void }

const rates = [
  ["R01", 16, 9600, 0x0683, 0x0d03],
  ["R02", 16, 19200, 0x0341, 0x0681],
  ["R03", 16, 38400, 0x01a1, 0x0341],
  ["R04", 16, 57600, 0x0116, 0x0226],
  ["R05", 16, 115200, 0x008b, 0x0113],
  ["R06", 16, 230400, 0x0045, 0x0085],
  ["R07", 16, 460800, 0x0023, 0x0043],
  ["R08", 16, 921600, 0x0011, 0x0021],
  ["R09", 45, 9600, 0x1250, 0x24a0],
  ["R10", 45, 19200, 0x0928, 0x1250],
  ["R11", 45, 38400, 0x0494, 0x0924],
  ["R12", 45, 57600, 0x030d, 0x0615],
  ["R13", 45, 115200, 0x0187, 0x0307],
  ["R14", 45, 230400, 0x00c3, 0x0183],
  ["R15", 45, 460800, 0x0062, 0x00c2],
  ["R16", 45, 921600, 0x0031, 0x0061],
] as const

function checkRate({ core, configure, send, listen, errors }: Wire, brr: number, over8: boolean, peerRate: number) {
  configure(over8 ? 0xa02c : 0x202c, 0, 0, brr)
  core.until(() => core.word("phaseTick") === 100, 0.02)
  const peer = uartFormat(peerRate)
  send([0x55, 0xa5, 0, 0xff], peer)
  core.run(5 * frameSeconds(peer))
  expect.soft(listen(peer), `peer at ${peerRate} Bd`).toEqual([0x55, 0xa5, 0, 0xff])
  expect.soft(errors(), "PE FE NF ORE").toEqual([0, 0, 0, 0])
}

const sweeps = rates.flatMap(([id, mhz, baud, brr, over8]) =>
  [16, 8].flatMap(samples => {
    const actual = mhz * 1e6 / brr
    const peers = Math.abs(actual / baud - 1) < (samples === 8 ? 0.02 : 0.0333) ? [actual, baud] : [actual]
    return peers.map((peer): Probe => ({
      name: `${id} ×${samples} ${baud} Bd on ${mhz} MHz with ${peer === actual ? "matched" : "nominal"} peer`,
      phase: mhz === 16 ? "H" : "P",
      run: port => checkRate(port, samples === 16 ? brr : over8, samples === 8, peer),
    }))
  }),
)

const formats = [
  ["V01", "8N1", 0x202c, [0x55], [0x55]],
  ["V02", "7E1", 0x252c, [0x41, 0x43], [0x41, 0xc3]],
  ["V03", "7O1", 0x272c, [0x41, 0x43], [0xc1, 0x43]],
  ["V04", "8E1", 0x352c, [0x80, 0xff], [0x180, 0xff]],
  ["V05", "8O2", 0x372c, [0x80, 0xff], [0x80, 0x1ff]],
  ["V06", "9N1", 0x302c, [1, 0x101, 0x1ff], [1, 0x101, 0x1ff]],
  ["V06", "9N2", 0x302c, [1, 0x101, 0x1ff], [1, 0x101, 0x1ff]],
  ["V07", "8N2", 0x202c, [0x55], [0x55]],
] as const

function checkFormat({ core, configure, send, listen, errors, read }: Wire, [, name, cr1, input, dr]: typeof formats[number]) {
  const format = uartFormat(45e6 / 391, parseFormatName(name)!)
  configure(cr1, format.stopBits === 2 ? 0x2000 : 0)
  core.run(2 * frameSeconds(format))
  for (const [i, word] of input.entries()) {
    send([word], format)
    core.until(() => core.edges("PA2").some(e => !e.level), F, T)
    const stopEnd = core.edges("PA2").find(e => !e.level)!.time + frameSeconds(format)
    core.runUntil(stopEnd - T / 4)
    expect.soft(read(SR) & 0x40, "TC inside last stop").toBe(0)
    core.runUntil(stopEnd + T / 4)
    expect.soft(read(SR) & 0x40, "TC after last stop").toBe(0x40)
    expect.soft(core.word("lastDR"), `DR word ${i}`).toBe(dr[i])
    expect.soft(listen(format), `TX word ${i}`).toEqual([word])
  }
  expect.soft(errors(), "PE FE NF ORE").toEqual([0, 0, 0, 0])
}

const echoes = formats.map((row): Probe => ({
  name: `${row[0]} preserves ${row[1]} payloads and emits the correct parity`,
  run: port => checkFormat(port, row),
}))

function badStop({ core }: Wire, word: number) {
  for (const edge of encodeFrame(word, core.time, normal)) {
    if (edge.time < core.time + 8.5 * T) core.drive("PA3", edge.level, edge.time)
  }
  core.drive("PA3", false, core.time + 9 * T)
  core.drive("PA3", true, core.time + 10 * T)
  core.run(F)
}

const faults: Probe[] = [
  {
    name: "V08 discards an 8E1 parity error",
    run(port) {
      port.configure(0x352c)
      port.core.run(22 * T)
      port.send([0x80], uartFormat(45e6 / 391, { dataBits: 9 }))
      rejected(port, 0x21, 0x80, [1, 0, 0, 0], even)
    },
  },
  {
    name: "V09 discards a nonzero word with a bad stop",
    run(port) {
      badStop(port, 0xa5)
      rejected(port, 0x22, 0xa5, [0, 1, 0, 0])
    },
  },
  {
    name: "V10 distinguishes a break from a zero byte",
    run(port) {
      badStop(port, 0)
      rejected(port, 0x22, 0, [0, 1, 0, 0])
      port.send([0])
      port.core.run(2 * F)
      expect.soft(port.listen(), "zero with a stop").toEqual([0])
    },
  },
  ...[false, true].map((framing): Probe => ({
    name: framing ? "V12 overrun suppresses the framing error" : "V11 discards both words on overrun",
    run(port) {
      port.write(ICER1, IRQ38)
      port.send([0x41])
      if (framing) badStop(port, 0x42)
      else port.send([0x42])
      port.core.run(T)
      port.write(ISER1, IRQ38)
      rejected(port, 0x28, framing ? undefined : 0x41, [0, 0, 0, 1])
    },
  })),
  {
    name: "V13 ONEBIT samples the high centre of a noisy bit",
    run({ core, configure, listen, errors }) {
      configure(0x202c, 0, 1 << 11)
      core.run(2 * F)
      for (const edge of encodeFrame(0x55, core.time, normal)) core.drive("PA3", edge.level, edge.time)
      core.drive("PA3", false, core.time + T * (1.5 - 1.5 / 16))
      core.drive("PA3", true, core.time + T * (1.5 - 0.5 / 16))
      core.run(3 * F)
      expect.soft(core.word("lastSR") & 0x2f, "RXNE alone").toBe(0x20)
      expect.soft(listen(), "single sample").toEqual([0x55])
      expect.soft(errors(), "PE FE NF ORE").toEqual([0, 0, 0, 0])
    },
  },
  {
    name: "V14 rejects a start only one sample wide",
    run(port) {
      port.core.drive("PA3", false, port.core.time)
      port.core.drive("PA3", true, port.core.time + T / 16)
      rejected(port, 0, 0, [0, 0, 0, 0])
    },
  },
  {
    name: "V15 sees a low stop from a peer at half the baud rate",
    run(port) {
      port.send([0], uartFormat(45e6 / 782))
      rejected(port, 0x22, 0, [0, 1, 0, 0])
    },
  },
]

function rejected(port: Wire, status: number, dr: number | undefined, counts: number[], format = normal) {
  const { core, listen, errors } = port
  core.run(3 * F)
  const saved = { sr: core.word("lastSR") & 0x2f, dr: core.word("lastDR") }
  expect.soft(saved, "saved RXNE, errors and data").toMatchObject(dr === undefined ? { sr: status } : { sr: status, dr })
  expect.soft(listen(), "no reply").toEqual([])
  expect.soft(errors(), "PE FE NF ORE").toEqual(counts)
  recover(port, counts, format)
}

function recover({ core, send, listen, errors }: Wire, counts: number[], format = normal) {
  core.run(2 * frameSeconds(format))
  send([0x55], format)
  core.run(2 * frameSeconds(format))
  expect.soft(listen(format), "recovery").toEqual([0x55])
  expect.soft(errors(), "no further errors").toEqual(counts)
}

function checkErrorGate(port: Wire, dma: boolean) {
  const { configure, core, read, listen } = port
  configure(0x200c, 0, dma ? 0x41 : 1)
  core.run(2 * F)
  badStop(port, 0xa5)
  core.run(2 * F)
  expect.soft(core.word("framingErrors"), "IRQ38").toBe(Number(dma))
  expect.soft(read(SR) & 0x2f, "unserviced flags").toBe(dma ? 0 : 0x22)
  read(DR)
  expect.soft(listen(), "bad stop").toEqual([])
  configure()
  recover(port, [0, Number(dma), 0, 0])
}

const clockChecks: Probe[] = [
  {
    name: "A04 no MCO leaves the board waiting on HSI (RM0390 pp. 120, 128)",
    phase: "H",
    run({ core, read, listen }) {
      core.mcu.setClockSources(null, null)
      core.runUntil(1)
      core.until(() => !!(read(0x40023800) & 0x10000), 0.01)
      core.run(0.01)
      expect.soft(read(0x40023800) & 0x3030000, "HSEON without HSERDY or PLL").toBe(0x10000)
      expect.soft(read(0x40023808) & 12, "SWS").toBe(0)
      expect.soft(core.word("phase"), "HSI phase").toBe(0x48)
      expect.soft(listen(), "silent").toEqual([])
    },
  },
  {
    name: "A06 B1 qualifies the twentieth consecutive sample after bounce (RM0390 pp. 187, 245)",
    phase: "H",
    run({ core, listen }) {
      core.until(() => core.word("phaseTick") === 100, 0.02)
      const start = core.time
      const beforeSample = (tick: number) => start + (tick - 100 - 0.5) / 1000
      for (const [first, last] of [[101, 103], [105, 106], [109, 399], [419, 425], [446, 465]] as const) {
        core.drive("PC13", false, beforeSample(first))
        core.drive("PC13", true, beforeSample(last + 1))
      }
      for (const [tick, edges, presses] of [[127, 3, 0], [128, 3, 1], [425, 4, 1], [464, 5, 1], [465, 5, 2]] as const) {
        core.runUntil(start + (tick - 100 + 0.25) / 1000)
        expect.soft([core.word("extiEdges"), core.word("presses")], `tick ${tick}`).toEqual([edges, presses])
      }
      expect.soft(listen(), "silent").toEqual([])
    },
  },
  {
    name: "A08 tick wrap preserves blink, button qualification and echo (PM0214 p. 248)",
    run({ core, read, write, send, listen }) {
      core.until(() => core.word("phaseTick") === 100, 0.02)
      write(core.address("phaseTick"), 0xfffffff0)
      write(core.address("lastBlink"), 0xfffffff0)
      core.drive("PC13", false, core.time)
      core.run(0.005)
      send([0x41])
      core.run(0.014)
      expect.soft(listen(), "echo before qualification").toEqual([0x41])
      expect.soft(core.word("presses"), "19 ms").toBe(0)
      core.run(0.001)
      expect.soft([core.word("phaseTick"), core.word("presses")], "20 ms").toEqual([4, 1])
      core.run(0.479)
      expect.soft(read(0x40020014) & 0x20, "499 ms").toBe(0)
      core.run(0.001)
      expect.soft([core.word("phaseTick"), read(0x40020014) & 0x20], "500 ms").toEqual([484, 0x20])
    },
  },
  {
    name: "A11 the shifter and data register drain in two frames (RM0390 pp. 781–782)",
    run({ core, read, write, listen }) {
      read(SR)
      write(DR, 0x55)
      expect.soft(read(SR) & 0xc0, "shifter busy").toBe(0x80)
      write(DR, 0xaa)
      expect.soft(read(SR) & 0xc0, "both busy").toBe(0)
      core.run(F)
      expect.soft(read(SR) & 0xc0, "one frame").toBe(0x80)
      core.run(F)
      expect.soft(read(SR) & 0xc0, "two frames").toBe(0xc0)
      expect.soft(listen(), "TX").toEqual([0x55, 0xaa])
    },
  },
  {
    name: "A14 PCLK1 changes under an enabled USART (RM0390 pp. 132–133, 787)",
    run({ core, read, write, listen }) {
      write(0xe000e010, 0)
      for (const [sw, hz] of [[0, 4e6], [2, 45e6]] as const) {
        write(0x40023808, 0x9400 | sw)
        core.until(() => (read(0x40023808) & 12) === sw << 2, 0.001)
        read(SR)
        write(DR, 0x55)
        core.run(10 * 391 / hz)
        expect.soft(read(SR) & 0x40, "TC").toBe(0x40)
        expect.soft(listen(uartFormat(hz / 391)), `PCLK1 ${hz}`).toEqual([0x55])
      }
    },
  },
  {
    name: "A15 a mid-frame switch retimes the next complete frame (RM0390 pp. 133, 787)",
    run({ core, read, write, listen }) {
      write(0xe000e010, 0)
      read(SR)
      write(DR, 0x55)
      write(DR, 0xaa)
      core.run(4.5 * T)
      write(0x40023808, 0x9400)
      core.until(() => (read(0x40023808) & 12) === 0, T, T / 16)
      core.until(() => !!(read(SR) & 0x80), 10 * 391 / 4e6, T)
      const edges = core.edges("PA2")
      edges.splice(0, edges.length - 1)
      core.run(10 * 391 / 4e6)
      expect.soft(listen(uartFormat(4e6 / 391)), "complete frame at 4 MHz").toEqual([0xaa])
      expect.soft(read(SR) & 0x40, "TC").toBe(0x40)
      write(0x40023808, 0x9402)
    },
  },
]

const diagnostics: Probe[] = [
  {
    name: "V07 checks only stop one and raises RXNE at its end",
    run({ core, configure, read, write, listen }) {
      write(ICER1, IRQ38)
      configure(0x202c, 0x2000)
      core.run(22 * T)
      const start = core.time
      for (const edge of encodeFrame(0x55, start, normal)) core.drive("PA3", edge.level, edge.time)
      core.drive("PA3", false, start + 10.25 * T)
      core.drive("PA3", true, start + 10.75 * T)
      core.runUntil(start + 9.75 * T)
      expect.soft(read(SR) & 0x20, "inside first stop").toBe(0)
      core.runUntil(start + 10.01 * T)
      expect.soft(read(SR) & 0x2f, "start of second stop").toBe(0x20)
      core.runUntil(start + 11 * T)
      expect.soft(read(SR) & 0x2f, "second stop ignored").toBe(0x20)
      expect.soft(read(DR), "word").toBe(0x55)
      expect.soft(listen(), "IRQ masked").toEqual([])
    },
  },
  {
    name: "V16 IDLE fires once per gap and rearms on the next word",
    run({ core, configure, send, listen }) {
      configure(0x203c)
      core.run(2 * F)
      for (const count of [1, 2]) {
        send([0x55])
        core.run(0.9 * F)
        expect.soft(core.word("idleEvents"), "short gap").toBe(count - 1)
        core.run(0.2 * F)
        expect.soft(core.word("idleEvents"), "one idle frame").toBe(count)
        core.run(2 * F)
        expect.soft(core.word("idleEvents"), "no repeat").toBe(count)
        expect.soft(listen(), "IDLE contributes no data").toEqual([0x55])
      }
    },
  },
  { name: "V17 EIE alone leaves IRQ38 quiet", run: port => checkErrorGate(port, false) },
  { name: "V17 EIE and DMAR raise IRQ38", run: port => checkErrorGate(port, true) },
  {
    name: "V18 DR alone leaves FE set until SR then DR",
    run(port) {
      const { write, read, listen } = port
      write(ICER1, IRQ38)
      read(DR)
      badStop(port, 0xa5)
      expect.soft(read(DR), "DR before SR").toBe(0xa5)
      expect.soft(read(SR) & 0x2f, "RXNE cleared, FE retained").toBe(2)
      read(DR)
      expect.soft(read(SR) & 0x2f, "ordered clear").toBe(0)
      expect.soft(listen(), "IRQ masked").toEqual([])
      write(ISER1, IRQ38)
      recover(port, [0, 0, 0, 0])
    },
  },
  {
    name: "V19 a write after SR may clear PE but leaves the received word (ES0298 p. 26)",
    run(port) {
      const { core, write, read, configure, send, listen } = port
      write(ICER1, IRQ38)
      configure(0x352c)
      core.run(22 * T)
      send([0x80], uartFormat(45e6 / 391, { dataBits: 9 }))
      expect.soft(read(SR) & 0x2f, "parity fault").toBe(0x21)
      write(DR, 0x55)
      expect.soft([0x20, 0x21], "PE loss allowed").toContain(read(SR) & 0x2f)
      expect.soft(read(DR), "RDR").toBe(0x80)
      core.run(22 * T)
      expect.soft(listen(even), "TX with parity").toEqual([0x55])
      write(ISER1, IRQ38)
      recover(port, [0, 0, 0, 0], even)
    },
  },
  {
    name: "V20 a stale HSI divider changes TX to 45 MHz / 139 until corrected",
    run(port) {
      const { core, write, read, listen } = port
      write(BRR, 0x8b)
      read(SR)
      write(DR, 0x55)
      core.run(2 * F)
      expect.soft(read(SR) & 0x40, "TC").toBe(0x40)
      expect.soft(listen(uartFormat(45e6 / 139)), "stale divider").toEqual([0x55])
      write(BRR, 0x187)
      recover(port, [0, 0, 0, 0])
    },
  },
  {
    name: "A12 both interrupt queues wrap without losing a word",
    run({ core, send, listen, errors }) {
      const burst = Array.from({ length: 32 }, () => [0, 0x7f, 0x80, 0xff]).flat()
      for (let i = 0; i < 3; i++) {
        send(burst)
        core.run(2 * F)
        expect.soft(listen(), `burst ${i + 1}`).toEqual(burst)
      }
      expect.soft([core.word("rxWords"), core.word("txWords")], "words").toEqual([384, 384])
      expect.soft(errors(), "PE FE NF ORE").toEqual([0, 0, 0, 0])
    },
  },
  {
    name: "an error cancels the partial expression and CR folding",
    program: image,
    run(port) {
      const { core, send, listen } = port
      send([0x31, 0x2b])
      badStop(port, 0xa5)
      send([0x32, 0x0d])
      badStop(port, 0xa5)
      send([0x0a])
      core.run(20 * F)
      expect.soft(listen(), "damaged line").toEqual([...Buffer.from("1+2\r\nERR SYNTAX\r\n\r\n")])
    },
  },
]

describe("STM32F446RE USART2 with the Nucleo calculator image", () => {
  it.each([...sweeps, ...echoes, ...faults, ...diagnostics, ...clockChecks])("$name (RM0390 pp. 782–788, 797, 799, 815–822)", ({ phase, program, run }) => {
    const port = wire(phase, program)
    run(port)
    expect.soft(port.core.word("drops"), "full queues").toBe(0)
  })
})
