import { expect, it } from "vitest"
import { boardView, moveView, readBoard, zoomView } from "../../src/schematic/boards/model"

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

it("LibrePCB separation: round trips the placement data alone, without changing the input", () => {
  const data = fixture()
  const original = structuredClone(data)
  const first = readBoard(data)
  expect(data).toEqual(original)
  expect(readBoard(JSON.parse(JSON.stringify(first)))).toEqual(original)
  expect(Object.isFrozen(first.parts[0])).toBe(true)
  expect(Object.isFrozen(data.parts[0])).toBe(false)
})

it("rejects accessors, hidden overrides, prototypes and array properties before executing any supplied code", () => {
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
    expect.soft(() => readBoard(data)).toThrow()
  }
  expect(reads).toBe(0)
})

it.each([
  { version: 2 }, { width: 0 }, { height: Infinity }, { zoom: 2 }, { outline: "<path/>" },
  { models: [] }, { models: ["hc-sr04"] }, { models: ["toString"] },
  { models: ["arduino-nano","arduino-nano"] }, { models: ["arduino-nano","arduino-uno"] },
  { main: "J1" }, { main: "U99" }, { mounts: [[70,5]] }, { mounts: [5,5] }, { modelPrint: { "arduino-uno": {} } },
  { print: [{ kind: "BoardLogo", logo: "homemade", x: 5, y: 5 }] }, { print: [{ kind: "BoardText", text: "A", x: 5, y: 5, size: 1, path: "M0 0" }] },
  { print: [{ kind: "BoardText", text: "A", x: 65, y: 5, size: 1 }] }, { print: [{ kind: "Path", x: 5, y: 5 }] },
  { parts: [] }, { soon: [{ ref: "X", name: "Unknown", x: 10, y: 10, width: 5, height: 5 }] },
])("rejects unsupported schema, model or unverified reservation %j", patch => {
  expect(() => readBoard({ ...fixture(), ...patch })).toThrow()
})

it.each([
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
] as const)("checks placement %i against the fixed library and live model %j", (index, patch) => {
  const data = fixture()
  Object.assign(data.parts[index], patch)
  expect(() => readBoard(data)).toThrow()
})

it("rejects omissions of any header or functional device and injections of new electrical endpoints", () => {
  const board = fixture()
  board.parts.forEach((_,index) => {
    if (index !== 3) expect(() => readBoard({ ...board, parts: board.parts.toSpliced(index,1) })).toThrow()
  })
  expect(() => readBoard({ ...board, parts: [...board.parts, { ref: "J5", kind: "Pin", x: 12, y: 12 }] })).toThrow()
})

it("SVG coordinates: fit contains the board, screen motion is independent of zoom and zoom preserves the pointer anchor", () => {
  for (const [w,h] of [[320,240],[1600,800],[600,900]]) {
    const view = boardView(fixture(),w,h)
    expect(view.scale * 60).toBeLessThan(w)
    expect(view.scale * 80).toBeLessThan(h)
    for (const factor of [0.001, .5, 1, 2, 1e5]) {
      const target = zoomView(view, factor, 103, 59)
      expect((103-target.x)/target.scale).toBeCloseTo((103-view.x)/view.scale,9)
      expect((59-target.y)/target.scale).toBeCloseTo((59-view.y)/view.scale,9)
      expect(target.scale).toBeGreaterThan(0)
      expect(target.scale).toBeLessThan(100)
      expect(moveView(target,12,-8)).toEqual({ ...target, x: target.x+12, y: target.y-8 })
    }
  }
})
