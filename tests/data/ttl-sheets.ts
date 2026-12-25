type InputGroup = { pins: string; iilMa: number; iihUa: number; ohms: number; absoluteV: number }
type SupplyRow = { at: "allLow" | "allHigh" | "oneHigh" | "clocksLow" | "afterReset"; typMa: number; maxMa: number }
type Path = { from: string; to: string; when?: string; plh?: [typ: number | null, max: number]; phl?: [typ: number | null, max: number] }

export type TtlSheet = {
  sheet: string
  pinout: { page: number; pins: string }
  table: { page: number; columns: string; rows: string[] }
  supply: { page: number; volts: [number, number] }
  inputs: { page: number; circuit: string; groups: InputGroup[] }
  outputs: { page: number; vohMin: number; vol8mATyp: number } | null
  icc: { page: number; rows: SupplyRow[] }
  delays: { page: number; paths: Path[] }
}

const QUAD = "1A 1B 1Y 2A 2B 2Y GND 3Y 3A 3B 4Y 4A 4B VCC"
const EACH_AB = "1A 1B 2A 2B 3A 3B 4A 4B"

export const TTL_SHEETS: Record<string, TtlSheet> = {
  "74ls00": {
    sheet: "SDLS025D",
    pinout: { page: 3, pins: "1A 1B 1Y 2A 2B 2Y GND 3Y 3B 3A 4Y 4B 4A VCC" },
    table: { page: 10, columns: "A B Y", rows: ["H H L", "L X H", "X L H"] },
    supply: { page: 4, volts: [4.75, 5.25] },
    inputs: { page: 6, circuit: "SDLS025B p3", groups: [{ pins: EACH_AB, iilMa: 0.4, iihUa: 20, ohms: 20e3, absoluteV: 7 }] },
    outputs: { page: 6, vohMin: 2.5, vol8mATyp: 0.35 },
    icc: { page: 6, rows: [{ at: "allLow", typMa: 0.8, maxMa: 1.6 }, { at: "allHigh", typMa: 2.4, maxMa: 4.4 }] },
    delays: { page: 7, paths: [{ from: "A B", to: "Y", when: "other high", plh: [9, 15], phl: [10, 15] }] },
  },
  "74ls04": {
    sheet: "SDLS029C",
    pinout: { page: 1, pins: "1A 1Y 2A 2Y 3A 3Y GND 4Y 4A 5Y 5A 6Y 6A VCC" },
    table: { page: 2, columns: "A Y", rows: ["H L", "L H"] },
    supply: { page: 6, volts: [4.75, 5.25] },
    inputs: { page: 6, circuit: "SDLS029C p4", groups: [{ pins: "1A 2A 3A 4A 5A 6A", iilMa: 0.4, iihUa: 20, ohms: 20e3, absoluteV: 7 }] },
    outputs: { page: 6, vohMin: 2.7, vol8mATyp: 0.25 },
    icc: { page: 6, rows: [{ at: "allLow", typMa: 1.2, maxMa: 2.4 }, { at: "allHigh", typMa: 3.6, maxMa: 6.6 }] },
    delays: { page: 6, paths: [{ from: "A", to: "Y", plh: [9, 15], phl: [10, 15] }] },
  },
  "74ls08": {
    sheet: "SDLS033",
    pinout: { page: 1, pins: QUAD },
    table: { page: 1, columns: "A B Y", rows: ["H H H", "L X L", "X L L"] },
    supply: { page: 4, volts: [4.75, 5.25] },
    inputs: { page: 4, circuit: "SDLS033 p2", groups: [{ pins: EACH_AB, iilMa: 0.4, iihUa: 20, ohms: 20e3, absoluteV: 7 }] },
    outputs: { page: 4, vohMin: 2.7, vol8mATyp: 0.35 },
    icc: { page: 4, rows: [{ at: "allHigh", typMa: 2.4, maxMa: 4.8 }, { at: "allLow", typMa: 4.4, maxMa: 8.8 }] },
    delays: { page: 4, paths: [{ from: "A B", to: "Y", when: "other high", plh: [8, 15], phl: [10, 20] }] },
  },
  "74ls32": {
    sheet: "SDLS100",
    pinout: { page: 1, pins: QUAD },
    table: { page: 1, columns: "A B Y", rows: ["H X H", "X H H", "L L L"] },
    supply: { page: 4, volts: [4.75, 5.25] },
    inputs: { page: 4, circuit: "SDLS100 p2", groups: [{ pins: EACH_AB, iilMa: 0.4, iihUa: 20, ohms: 20e3, absoluteV: 7 }] },
    outputs: { page: 4, vohMin: 2.7, vol8mATyp: 0.35 },
    icc: { page: 4, rows: [{ at: "oneHigh", typMa: 3.1, maxMa: 6.2 }, { at: "allLow", typMa: 4.9, maxMa: 9.8 }] },
    delays: { page: 4, paths: [{ from: "A B", to: "Y", when: "other low", plh: [14, 22], phl: [14, 22] }] },
  },
  "74ls86": {
    sheet: "SDLS124",
    pinout: { page: 1, pins: QUAD },
    table: { page: 2, columns: "A B Y", rows: ["L L L", "L H H", "H L H", "H H L"] },
    supply: { page: 4, volts: [4.75, 5.25] },
    inputs: { page: 4, circuit: "SDLS124 p2", groups: [{ pins: EACH_AB, iilMa: 0.8, iihUa: 40, ohms: 12.5e3, absoluteV: 7 }] },
    outputs: { page: 4, vohMin: 2.7, vol8mATyp: 0.35 },
    icc: { page: 4, rows: [{ at: "allLow", typMa: 6.1, maxMa: 10 }] },
    delays: {
      page: 4,
      paths: [
        { from: "A B", to: "Y", when: "other low", plh: [12, 23], phl: [10, 17] },
        { from: "A B", to: "Y", when: "other high", plh: [20, 30], phl: [13, 22] },
      ],
    },
  },
  "74ls74": {
    sheet: "SDLS119",
    pinout: { page: 1, pins: "/1CLR 1D 1CLK /1PRE 1Q /1Q GND /2Q 2Q /2PRE 2CLK 2D /2CLR VCC" },
    table: { page: 1, columns: "PRE CLR CLK D Q QN", rows: ["L H X X H L", "H L X X L H", "L L X X H H", "H H ↑ H H L", "H H ↑ L L H", "H H L X Q0 /Q0"] },
    supply: { page: 5, volts: [4.75, 5.25] },
    inputs: {
      page: 5,
      circuit: "SDLS119 p3",
      groups: [
        { pins: "1D 2D", iilMa: 0.4, iihUa: 20, ohms: 31e3, absoluteV: 7 },
        { pins: "1CLK 2CLK", iilMa: 0.4, iihUa: 20, ohms: 18e3, absoluteV: 7 },
        { pins: "1PRE 1CLR 2PRE 2CLR", iilMa: 0.8, iihUa: 40, ohms: 8e3, absoluteV: 7 },
      ],
    },
    outputs: { page: 5, vohMin: 2.7, vol8mATyp: 0.35 },
    icc: { page: 5, rows: [{ at: "clocksLow", typMa: 4, maxMa: 8 }] },
    delays: { page: 5, paths: [{ from: "CLK PRE CLR", to: "Q QN", plh: [13, 25], phl: [25, 40] }] },
  },
  "74ls76": {
    sheet: "SDLS121",
    pinout: { page: 1, pins: "1CLK /1PRE /1CLR 1J VCC 2CLK /2PRE /2CLR 2J /2Q 2Q 2K GND /1Q 1Q 1K" },
    table: {
      page: 1,
      columns: "PRE CLR CLK J K Q QN",
      rows: ["L H X X X H L", "H L X X X L H", "L L X X X H H", "H H ↓ L L Q0 /Q0", "H H ↓ H L H L", "H H ↓ L H L H", "H H ↓ H H /Q0 Q0", "H H H X X Q0 /Q0"],
    },
    supply: { page: 6, volts: [4.75, 5.75] },
    inputs: {
      page: 6,
      circuit: "SDLS121 p4",
      groups: [
        { pins: "1J 1K 2J 2K", iilMa: 0.4, iihUa: 20, ohms: 30e3, absoluteV: 7 },
        { pins: "1PRE 1CLR 2PRE 2CLR", iilMa: 0.8, iihUa: 60, ohms: 8.25e3, absoluteV: 7 },
        { pins: "1CLK 2CLK", iilMa: 0.8, iihUa: 80, ohms: 8.25e3, absoluteV: 7 },
      ],
    },
    outputs: { page: 6, vohMin: 2.7, vol8mATyp: 0.35 },
    icc: { page: 6, rows: [{ at: "clocksLow", typMa: 4, maxMa: 6 }] },
    delays: { page: 6, paths: [{ from: "CLK PRE CLR", to: "Q QN", plh: [15, 20], phl: [15, 20] }] },
  },
  "74ls90": {
    sheet: "SDLS940A",
    pinout: { page: 1, pins: "CKB R0(1) R0(2) NC VCC R9(1) R9(2) QC QB GND QD QA NC CKA" },
    table: {
      page: 3,
      columns: "R01 R02 R91 R92 QD QC QB QA",
      rows: ["H H L X L L L L", "H H X L L L L L", "X X H H H L L H", "X L X L count", "L X L X count", "L X X L count", "X L L X count"],
    },
    supply: { page: 8, volts: [4.75, 5.25] },
    inputs: {
      page: 8,
      circuit: "SDLS940A p5",
      groups: [
        { pins: "R01 R02 R91 R92", iilMa: 0.4, iihUa: 20, ohms: 20e3, absoluteV: 7 },
        { pins: "CKA", iilMa: 2.4, iihUa: 40, ohms: 10e3 / 3, absoluteV: 5.5 },
        { pins: "CKB", iilMa: 3.2, iihUa: 80, ohms: 1 / (1 / 6.7e3 + 1 / 6.7e3 + 1 / 5e3), absoluteV: 5.5 },
      ],
    },
    outputs: { page: 8, vohMin: 2.7, vol8mATyp: 0.35 },
    icc: { page: 8, rows: [{ at: "afterReset", typMa: 9, maxMa: 15 }] },
    delays: {
      page: 9,
      paths: [
        { from: "CKA", to: "QA", plh: [10, 16], phl: [12, 18] },
        { from: "CKA", to: "QD", when: "QA to CKB", plh: [32, 48], phl: [34, 50] },
        { from: "CKB", to: "QB", plh: [10, 16], phl: [14, 21] },
        { from: "CKB", to: "QC", plh: [21, 32], phl: [23, 35] },
        { from: "CKB", to: "QD", plh: [21, 32], phl: [23, 35] },
        { from: "R0", to: "QA QB QC QD", phl: [26, 40] },
        { from: "R9", to: "QA QD", plh: [20, 30] },
        { from: "R9", to: "QB QC", phl: [26, 40] },
      ],
    },
  },
  "74ls93": {
    sheet: "SDLS940A",
    pinout: { page: 1, pins: "CKB R0(1) R0(2) NC VCC NC NC QC QB GND QD QA NC CKA" },
    table: { page: 3, columns: "R01 R02 QD QC QB QA", rows: ["H H L L L L", "L X count", "X L count"] },
    supply: { page: 8, volts: [4.75, 5.25] },
    inputs: {
      page: 9,
      circuit: "SDLS940A p5",
      groups: [
        { pins: "R01 R02", iilMa: 0.4, iihUa: 20, ohms: 20e3, absoluteV: 7 },
        { pins: "CKA", iilMa: 2.4, iihUa: 80, ohms: 10e3 / 3, absoluteV: 5.5 },
        { pins: "CKB", iilMa: 1.6, iihUa: 80, ohms: 1 / (1 / 15e3 + 1 / 15e3 + 1 / 10e3), absoluteV: 5.5 },
      ],
    },
    outputs: { page: 9, vohMin: 2.7, vol8mATyp: 0.35 },
    icc: { page: 9, rows: [{ at: "afterReset", typMa: 9, maxMa: 15 }] },
    delays: {
      page: 9,
      paths: [
        { from: "CKA", to: "QA", plh: [10, 16], phl: [12, 18] },
        { from: "CKA", to: "QD", when: "QA to CKB", plh: [46, 70], phl: [46, 70] },
        { from: "CKB", to: "QB", plh: [10, 16], phl: [14, 21] },
        { from: "CKB", to: "QC", plh: [21, 32], phl: [23, 35] },
        { from: "CKB", to: "QD", plh: [34, 51], phl: [34, 51] },
        { from: "R0", to: "QA QB QC QD", phl: [26, 40] },
      ],
    },
  },
  "74ls47": {
    sheet: "SDLS111",
    pinout: { page: 1, pins: "B C /LT /BI/RBO /RBI D A GND e d c b a g f VCC" },
    table: {
      page: 3,
      columns: "LT RBI D C B A BI/RBO segments",
      rows: [
        "H H L L L L H abcdef", "H X L L L H H bc", "H X L L H L H abdeg", "H X L L H H H abcdg",
        "H X L H L L H bcfg", "H X L H L H H acdfg", "H X L H H L H cdefg", "H X L H H H H abc",
        "H X H L L L H abcdefg", "H X H L L H H abcfg", "H X H L H L H deg", "H X H L H H H cdg",
        "H X H H L L H bfg", "H X H H L H H adfg", "H X H H H L H defg", "H X H H H H H -",
        "X X X X X X L -", "H L L L L L L -", "L X X X X X H abcdefg",
      ],
    },
    supply: { page: 11, volts: [4.75, 5.25] },
    inputs: {
      page: 11,
      circuit: "SDLS111 p8",
      groups: [
        { pins: "A B C D", iilMa: 0.4, iihUa: 20, ohms: 25e3, absoluteV: 7 },
        { pins: "LT RBI", iilMa: 0.4, iihUa: 20, ohms: 20e3, absoluteV: 7 },
      ],
    },
    outputs: null,
    icc: { page: 11, rows: [{ at: "allHigh", typMa: 7, maxMa: 13 }] },
    delays: { page: 11, paths: [{ from: "A", to: "a b c d e f g", plh: [null, 100], phl: [null, 100] }, { from: "RBI", to: "a b c d e f", plh: [null, 100], phl: [null, 100] }] },
  },
}

export const MOTOROLA_BARS: Record<string, string> = { "74ls76": "1CLK 2CLK", "74ls90": "CKA CKB", "74ls93": "CKA CKB", "74ls47": "a b c d e f g" }
