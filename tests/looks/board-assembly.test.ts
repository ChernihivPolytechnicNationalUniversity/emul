import { describe, expect, it } from "vitest"
import { readBoard } from "../../src/schematic/boards/model"

const fixture = () => ({
  version: 1, models: ["arduino-nano"], main: "IC3", width: 60, height: 80, print: [], soon: [],
  parts: [
    { ref: "J1", kind: "PinHeader", x: 5.08, y: 30.48 },
    { ref: "J2", kind: "PinHeader", x: 55.88, y: 30.48 },
    { ref: "J4", kind: "PinHeader", x: 30.48, y: 67.31 },
    { ref: "IC3", kind: "IcPackage", x: 30, y: 35, width: 8, height: 8, pins: 32, layout: "Four sides", angle: 45 },
    { ref: "SW1", kind: "PushButton", x: 30, y: 52, bind: "RESET", package: "4 × 2.5, cap Ø 1.9" },
    { ref: "J3", kind: "UsbConnector", x: 30, y: 5, bind: "USB" },
    ...[["L","yellow"], ["PWR","green"], ["RXLED","red"], ["TXLED","green"]].map(([bind,color],i) => ({ ref: bind, kind: "SmdLed", x: 20 + 4*i, y: 24, bind, color, length: 1.8 })),
    { ref: "VCP-RX", kind: "Pin", x: 35.56, y: 2.54, bind: "VCP-RX" },
    { ref: "VCP-TX", kind: "Pin", x: 25.4, y: 2.54, bind: "VCP-TX" },
  ],
})

// The reader and the gate name what they refuse; any other error is a crash.
const refusal = /^(?:Invalid|Unexpected|Unknown|Expected plain|Missing|Off-grid|The main part)/

describe("a board layout read from plain data", () => {
  it("round trips the placement data alone, without changing the input", () => {
    const data = fixture()
    const original = structuredClone(data)
    const first = readBoard(data)
    expect(data).toEqual(original)
    expect(readBoard(JSON.parse(JSON.stringify(first)))).toEqual(original)
    expect(Object.isFrozen(first.parts[0])).toBe(true)
    expect(Object.isFrozen(data.parts[0])).toBe(false)
  })

  it("rejects accessors, hidden overrides, prototypes and array properties without running their code", () => {
    let reads = 0
    const get = () => { reads++; return "PinHeader" }
    for (const change of [
      (data: ReturnType<typeof fixture>) => Object.defineProperty(data.parts[0],"kind",{ get }),
      (data: ReturnType<typeof fixture>) => Object.defineProperty(data,"width",{ value:60,enumerable:false }),
      (data: ReturnType<typeof fixture>) => Object.setPrototypeOf(data.parts[0],{ draw:"override" }),
      (data: ReturnType<typeof fixture>) => Object.assign(data.parts,{ draw:"override" }),
      (data: ReturnType<typeof fixture>) => Object.assign(data.models,{ [Symbol()]:true }),
      (data: ReturnType<typeof fixture>) => Object.defineProperty(data.soon,"0",{ get }),
    ]) {
      const data = fixture()
      change(data)
      expect.soft(() => readBoard(data), `${change.name}`).toThrow(/plain assembly fields|assembly container/)
    }
    expect(reads).toBe(0)
  })

  it("rejects an unsupported schema, model or reservation", () => {
    for (const patch of [
      { version: 2 }, { width: 0 }, { height: Infinity }, { zoom: 2 }, { outline: "<path/>" },
      { models: [] }, { models: ["hc-sr04"] }, { models: ["toString"] },
      { models: ["arduino-nano","arduino-nano"] }, { models: ["arduino-nano","arduino-uno"] },
      { main: "J1" }, { main: "U99" }, { mounts: [[70,5]] }, { mounts: [5,5] }, { modelPrint: { "arduino-uno": {} } },
      { print: [{ kind: "BoardLogo", logo: "homemade", x: 5, y: 5 }] }, { print: [{ kind: "BoardText", text: "A", x: 5, y: 5, size: 1, path: "M0 0" }] },
      { print: [{ kind: "BoardText", text: "A", x: 65, y: 5, size: 1 }] }, { print: [{ kind: "Path", x: 5, y: 5 }] },
      { parts: [] }, { soon: [{ ref: "X", name: "Unknown", x: 10, y: 10, width: 5, height: 5 }] },
      { print: [{ kind: "BoardLogo", logo: "resetArrow", x: 5, y: 5, scale: 0 }] },
    ]) expect.soft(() => readBoard({ ...fixture(), ...patch }), JSON.stringify(patch)).toThrow(refusal)
  })

  it("takes the same logo at a size that can be seen", () => {
    expect(() => readBoard({ ...fixture(), print: [{ kind: "BoardLogo", logo: "resetArrow", x: 5, y: 5, scale: 1 }] })).not.toThrow()
  })

  it("checks every placement against the library and the live model", () => {
    for (const [index, patch] of [
      [0,{ x: NaN }], [0,{ y: -1 }], [0,{ x: 0 }], [0,{ y: 4 }], [0,{ ref: "J2" }],
      [0,{ ref: "J7" }], [0,{ rows: [] }], [0,{ side: "Top" }], [0,{ onSelect: () => {} }],
      [0,{ placement: "Printed" }], [0,{ caption: " " }], [0,{ caption: "J1", showName: false }],
      [0,{ kind: "PCB" }], [0,{ kind: "Soon" }], [0,{ kind: "Custom" }], [0,{ kind: "toString" }],
      [1,{ x: 4 }], [1,{ x: 5.08 }], [1,{ x: 55.881 }], [3,{ pins: 1 }], [3,{ angle: 360 }], [3,{ angle: -1 }], [3,{ width: Infinity }],
      [3,{ layout: "New" }], [3,{ print: { first: "U1", render: "path" } }], [3,{ ref: " " }],
      [4,{ label: { text: "RESET", side: "outside" } }], [4,{ label: { text: "RESET", angle: 180 } }], [4,{ label: { text: " " } }],
      [6,{ label: { text: "L", svg: "path" } }], [4,{ legend: "RESET" }], [3,{ print: { second: "U1" } }], [3,{ print: { first: "U1", scale: 101 } }],
      [4,{ package: "fake" }], [4,{ bind: "L" }], [4,{ x: 60 }], [5,{ bind: "unbound" }],
      [6,{ color: "teal" }], [7,{ bind: "L" }], [8,{ length: 0 }],
    ] as const) {
      const data = fixture()
      Object.assign(data.parts[index], patch)
      expect.soft(() => readBoard(data), data.parts[index].ref+" "+Object.entries(patch).join()).toThrow(refusal)
    }
  })

  it("rejects omissions of any header or functional device and injections of new electrical endpoints", () => {
    const board = fixture()
    for (const part of board.parts.filter(p => p.kind !== "IcPackage"))
      expect.soft(() => readBoard({ ...board, parts: board.parts.filter(p => p !== part) }),part.ref).toThrow(/Missing connections/)
    expect.soft(() => readBoard({ ...board, parts: [...board.parts, { ref: "J5", kind: "Pin", x: 12, y: 12 }] })).toThrow(/Off-grid contact/)
  })
})
