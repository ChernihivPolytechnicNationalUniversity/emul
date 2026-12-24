import { useArgs, useEffect, useRef } from "storybook/preview-api"
import { expect, waitFor } from "storybook/test"
import { headerMountings, headerPlacements } from "@/schematic/pin-header"
import { liveArgs } from "@/docs/live-args"
import preview from "../../../.storybook/preview"
import { OpenHeaderBoard } from "./OpenHeaderBoard"
import { examples as banks, headerBanks, headerPreset } from "./pin-header-controls"
import { BoardHeaders, HeaderBanks, HeaderConnections, HeaderLabels, HeaderNumbering, HeaderProgramming, HeaderTables, ModuleHeaders, PinHeaderPreview } from "./PinHeaderPreview"
import { turnControl } from "./label-controls"

const examples = { layout: "padded" as const, controls: { disable: true } }

const meta = preview.meta({
  title: "Field/Contacts/PinHeader",
  component: PinHeaderPreview,
  args: {
    multipleRows: false, twoRows: false, named: false, bracketed: false, beside: false, numbered: true, sided: true,
    name: "", placement: "Bracket", example: "POWER", bracketStart: 4, bracketEnd: 8,
    labels: "Inline", labelSide: "Right", tableFrame: "Outline", sharedPositions: "", depths: "", captionOffset: 0,
    rowNames: "", rowNamesAt: "End", stagger: false, nameSize: 0, branches: "",
    rotation: 0, mirror: false, numbers: false, markFirst: true, rowPitch: 1, shroud: "None", mounting: "Straight", zoom: 100,
  },
  argTypes: {
    example: { name: "Pin bank", description: "Load the pinout, label positions and row names for a bank.", options: headerBanks, control: "select" },
    name: { name: "Group name", control: "text", description: "Leave empty to hide the name and bracket." },
    named: { table: { disable: true } },
    bracketed: { table: { disable: true } },
    beside: { table: { disable: true } },
    numbered: { table: { disable: true } },
    sided: { table: { disable: true } },
    placement: { name: "Name position", if: { arg: "named" }, options: headerPlacements, control: "inline-radio", description: "Place the name beside the pins, at either end or on a bracket." },
    captionOffset: { name: "Name offset (cells)", if: { arg: "beside" }, control: { type: "number", min: -20, max: 20, step: .05 }, description: "Shift the name from the centre along the strip." },
    bracketStart: { name: "Bracket start", if: { arg: "bracketed" }, control: { type: "number", min: 1, step: 1 }, description: "Count from the top at 0°. Each position includes all rows." },
    bracketEnd: { name: "Bracket end", if: { arg: "bracketed" }, control: { type: "number", min: 1, step: 1 }, description: "Include this position. The bracket follows the pins through rotation." },
    labels: { name: "Pin labels", options: ["Inline","Table"], control: "inline-radio", description: "Long names shrink to fit. A table keeps the signals on one side." },
    stagger: { name: "Stagger labels", if: { arg: "labels", eq: "Inline" }, control: "boolean", description: "Move every other label farther from the pins." },
    nameSize: { name: "Label size (mm)", if: { arg: "labels", eq: "Inline" }, options: [0,1,1.1,1.2,1.35,1.5], control: { type: "select", labels: { 0: "Fit each name" } }, description: "Print every name in one size. Fit shrinks a long name to the usual width." },
    branches: { name: "Branched names", if: { arg: "labels", eq: "Inline" }, control: "text", description: "Two more names for one pin, joined to its label by a small fork. Write 2: SCL/Rx and separate the pins with commas." },
    labelSide: { name: "Label side", if: { arg: "sided" }, options: ["Left","Right"], control: "inline-radio", description: "Place a table or a single list at 0°. Separate rows face outwards." },
    tableFrame: { name: "Table lines", if: { arg: "labels", eq: "Table" }, options: ["Outline","Grid","Open"], control: "inline-radio", description: "An outline marks changes between shared and separate cells." },
    depths: { name: "Cell depths (cells)", if: { arg:"labels",eq:"Table" }, control:"text", description: "For a single strip, enter one depth per pin, separated by commas. Clear to restore uniform cells." },
    sharedPositions: { name: "Shared positions", if: { arg: "labels", eq: "Table" }, control: "text", description: "Use 1, 2 or 1-2 to share across rows. On a single strip, 6-7 joins neighbours. Clear to split." },
    rowNames: { name: "Row names", control: "text", description: "One name per strip, separated by commas. Shared signals need distinct row names." },
    rowNamesAt: { name: "Row name position", if: { arg: "rowNames", truthy: true }, options: ["Start","End","Both"], control: "select", description: "Follows the first or last position as the header turns." },
    rotation: { ...turnControl, description: "Names stay readable as the block turns." },
    mirror: { name: "Mirror", control: "boolean", description: "View the opposite side without renumbering pins." },
    numbers: { name: "Pin numbers", if: { arg: "numbered" }, control: "boolean", description: "Uses the connector pinout. Select any contact for its signal." },
    markFirst: { name: "Pin 1 mark", if: { arg: "numbered" }, control: "boolean", description: "The triangle marks the first pin on each connector." },
    multipleRows: { table: { disable: true } },
    twoRows: { table: { disable: true } },
    rowPitch: { name: "Row spacing (cells)", if: { arg: "multipleRows" }, control: { type: "range", min: 1, max: 2, step: 0.25 }, description: "Changes the distance between parallel rows." },
    shroud: { name: "Box side", if: { arg: "twoRows" }, options: ["None","Left","Right"], control: "inline-radio", description: "Put a keyed box around a two-row header. The key faces the chosen side at 0°." },
    mounting: { name: "Mounting", if: { arg: "sided" }, options: headerMountings, control: "inline-radio", description: "Draw the bent legs of a right-angle header. They leave on the side away from the names." },
    zoom: { name: "Field zoom (%)", control: { type: "range", min: 75, max: 250, step: 5 }, description: "Scale the bank and contact spacing together." },
  },
})

const bank = meta.story({
  decorators: [(Story, { args, id }) => {
    const [, updateArgs] = useArgs()
    const previous = useRef(args.example)
    useEffect(() => {
      if (previous.current === args.example) return
      const bank = banks[args.example]
      const changePrint = bank.caption !== undefined || banks[previous.current].caption !== undefined
      previous.current = args.example
      if (liveArgs(id, args).example !== args.example) return
      updateArgs({ ...headerPreset(args.example), ...changePrint && { name:bank.caption ?? "", placement:bank.caption ? "Side" : "Bracket" } })
    }, [id, args, updateArgs])
    const named = !!args.name.trim()
    const placement = liveArgs(id, args).placement
    const bracketed = named && placement === "Bracket"
    const beside = named && placement === "Side"
    const { rows } = banks[args.example]
    const numbered = rows.flat().some(pin => pin.connectorPin != null)
    const sided = rows.length === 1 || args.labels === "Table" || bracketed
    useEffect(() => {
      const shown = { named, bracketed, beside, numbered, sided }
      if (Object.entries(shown).some(([key, value]) => args[key as keyof typeof shown] !== value)) updateArgs(shown)
    }, [args, named, bracketed, beside, numbered, sided, updateArgs])
    return <Story />
  }],
})

export const Playground = bank.extend({
  play: async ({ globals, canvasElement, userEvent }) => {
    if (!globals.exercise) return
    const pin = canvasElement.querySelector('[data-pin="CN2-4"]')!
    await expect(canvasElement.querySelector("[data-header-name], [data-bracket], output")).toBeNull()
    await userEvent.click(pin)
    await waitFor(() => expect(canvasElement.querySelector("output")).toHaveTextContent("CN2-4"))
    await userEvent.click(pin)
    await expect(canvasElement.querySelector("output")).toBeNull()
  },
})

export const Comparison = bank.extend({ name: "Scale comparison", args: { name: "POWER", named: true, bracketed: true } })

export const Labels = meta.story({
  parameters: examples,
  render: () => <HeaderLabels />,
  play: async ({ canvasElement }) => {
    const rows = canvasElement.querySelectorAll('[data-header="I2C"] [data-row-name]')
    await expect(Array.from(rows, el => el.textContent)).toEqual(["I2C1", "I2C4"])
    await expect(canvasElement.querySelectorAll('[data-header="I2S"] [data-nc]')).toHaveLength(2)
  },
})

export const PrintedLabels = meta.story({
  name: "Tables and ranges",
  parameters: examples,
  render: () => <HeaderTables />,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll('[data-table]')).toHaveLength(5)
    const label = (n: number) => canvasElement.querySelector<SVGTextElement>(`[data-cell="EXT2-${n}"] text`)!
    await expect(Array.from(canvasElement.querySelectorAll('[data-cell="EXT2-23"] text'), n => n.textContent)).toEqual(["+5V","USB"])
    await expect(canvasElement.querySelector('[data-pin="EXT2-23"]')).toHaveAccessibleName(/\+5V_USB/)
    await expect(label(23).getBoundingClientRect().height).toBeLessThan(label(23).closest("[data-cell]")!.getBoundingClientRect().height - 1)
    await expect(canvasElement.querySelectorAll('[data-header="ETH"] [data-cell]')).toHaveLength(12)
    await expect(canvasElement.querySelectorAll('[data-header="SAI1"] [data-cell]')).toHaveLength(10)
    await expect(canvasElement.querySelectorAll('[data-header="U5/U6"] [data-range]')).toHaveLength(3)
  },
})

export const BranchedNames = bank.extend({
  name: "Branched names",
  args: { example: "RCWL-1601", ...headerPreset("RCWL-1601"), numbered: false, nameSize: 1.2, zoom: 200 },
  play: async ({ canvasElement }) => {
    await expect(Array.from(canvasElement.querySelectorAll("[data-branch]"), name => name.textContent)).toEqual(["SCL","Rx","Tx","SDA"])
    await expect(canvasElement.querySelectorAll("[data-fork]")).toHaveLength(2)
    await expect(canvasElement.querySelector('[data-pin="TRIG"]')).toHaveAccessibleName(/Trig SCL Rx/)
  },
})

export const RightAngle = bank.extend({
  name: "Right-angle legs",
  args: { example: "POWER", ...headerPreset("POWER"), name: "POWER", named: true, bracketed: true, mounting: "Right angle", zoom: 200 },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-legs] > *")).toHaveLength(canvasElement.querySelectorAll("[data-pin]").length)
  },
})

export const MultipleRows = meta.story({
  name: "Multiple rows",
  parameters: examples,
  render: () => <HeaderBanks />,
  play: async ({ canvasElement }) => {
    for (const [i,count] of [3,1,8].entries()) {
      await expect(canvasElement.querySelectorAll("figure")[i].querySelectorAll("[data-header-body]")).toHaveLength(count)
    }
  },
})

export const Programming = meta.story({
  parameters: examples,
  render: () => <HeaderProgramming />,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-header="JTAG"] :is([data-bracket],[data-table])')).toBeNull()
    for (const title of ["ICSP", "JTAG", "SWD"]) {
      await expect(canvasElement.querySelector(`[data-header="${title}"] [data-header-name]`)).toHaveTextContent(title)
    }
  },
})

export const Numbering = meta.story({
  parameters: examples,
  render: () => <HeaderNumbering />,
  play: async ({ globals, canvas, canvasElement, userEvent }) => {
    if (!globals.exercise) return
    const rows = canvas.getByRole("combobox", { name: "Rows" })
    await userEvent.selectOptions(rows, "6")
    await waitFor(() => expect(Array.from(canvasElement.querySelectorAll("figure"), view =>
      view.querySelectorAll("[data-header-row]").length)).toEqual([6,6]))
    await userEvent.selectOptions(rows, "2")
  },
})

export const Connections = meta.story({
  parameters: examples,
  render: () => <HeaderConnections />,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-wire]")).toHaveLength(6)
    await expect(canvasElement.querySelectorAll("[data-pin-junction]")).toHaveLength(2)
  },
})

export const OpenBoard = meta.story({
  name: "Open746I-C",
  parameters: examples,
  render: () => <OpenHeaderBoard />,
  play: async ({ globals, canvasElement, canvas, userEvent }) => {
    if (!globals.exercise) return
    await waitFor(() => expect(canvasElement.querySelectorAll("[data-part=PinHeader] [data-pin]")).toHaveLength(358))
    await userEvent.click(canvasElement.querySelector('[data-ref="base:P4"] [data-pin]')!)
    await expect(canvasElement.querySelector("[data-header-detail] [data-header]")).toHaveAttribute("data-header", "I2C")
    await userEvent.selectOptions(canvas.getByRole("combobox"), "CN2")
    await expect(canvasElement.querySelector("[data-header-detail] [data-header]")).toHaveAttribute("data-header", "POWER")
  },
})

export const Boards = meta.story({
  name: "Board headers",
  parameters: examples,
  render: () => <BoardHeaders />,
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("combobox", { name: "Source" }).querySelectorAll("option")).toHaveLength(8)
  },
})

export const Modules = meta.story({
  name: "Module headers",
  parameters: examples,
  render: () => <ModuleHeaders />,
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("combobox", { name: "Source" }).querySelectorAll("option")).toHaveLength(4)
  },
})
