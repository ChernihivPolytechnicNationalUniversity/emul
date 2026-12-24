import { useState, type ReactNode } from "react"
import { useArgs, useEffect } from "storybook/preview-api"
import { expect, fn, waitFor } from "storybook/test"
import { openingKinds } from "@/schematic/pcb"
import preview from "../../../.storybook/preview"
import { BoardEditor, BoardSample } from "./BoardEditor"
import { PCB } from "./PCB"
import { DrillSections, OpeningSamples, PCBPreview, ProfileSamples, ZoomSamples } from "./PCBPreview"
import { boardProfiles, initialBoard, isCircular, sampleShapes, shieldRoom } from "@/schematic/boards/pcb-examples"

const examples = { layout: "padded" as const, controls: { disable: true } }
const rectangular = { arg: "circular", truthy: false }
const dimension = { type: "number", min: .1, step: .01 } as const
const meta = preview.meta({
  title: "Field/Boards/PCB",
  component: BoardSample,
  args: { circular: false, ...initialBoard, onChange: fn() },
  argTypes: {
    onChange: { table: { disable: true } },
    circular: { table: { disable: true } },
    shape: { name: "Outline", options: sampleShapes, control: "select", description: "Change the board shape without moving the openings." },
    width: { name: "Board width (mm)", if: rectangular, control: dimension, description: "Move the right edge." },
    height: { name: "Board height (mm)", if: rectangular, control: dimension, description: "Move the bottom edge." },
    diameter: { name: "Board diameter (mm)", if: { arg: "circular" }, control: { ...dimension, step: .001 }, description: "Resize the disc or ring along both axes." },
    radius: { name: "Corner radius (mm)", if: { arg: "shape", eq: "Rounded" }, control: { type: "number", min: 0, step: .01 }, description: "Corners stop at half the shorter side." },
    shieldStep: { name: "Shield step (mm)", if: { arg: "shape", eq: "Shield" }, control: { type: "number", min: shieldRoom.top, max: 100, step: .01 }, description: "Set the hole height where the right edge steps out. It stops at the edge corners." },
  },
})

function Example({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <article className="ref-page ref-example">
    <h1>{title}</h1><p className="ref-intro">{description}</p>{children}
  </article>
}

function SelectionExample() {
  const [selected, change] = useState(false)
  return <Example title="Selection" description="Click the board or press Enter or Space to toggle selection. Click a hole or press Escape to clear it.">
    <div className="board-state">
      <PCB profile={boardProfiles["Arduino Uno"]} pxPerMm={4} selected={selected} onSelect={change} />
      <output aria-live="polite">{selected ? "Selected, 3.6 px outline" : "Unselected, 3 px outline"}</output>
    </div>
  </Example>
}

const board = meta.story({
  decorators: [(Story, { args }) => {
    const [, updateArgs] = useArgs()
    const circular = isCircular(args.shape)
    useEffect(() => {
      if (circular !== args.circular) updateArgs({ circular })
    }, [circular, args.circular, updateArgs])
    const onChange: typeof args.onChange = patch => {
      args.onChange(patch)
      updateArgs(patch.shape ? { ...patch, circular: isCircular(patch.shape) } : patch)
    }
    return <Story args={{ ...args, onChange }} />
  }],
})

export const Playground = board.extend({
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-pcb]")).toHaveLength(1)
    await expect(canvasElement.querySelectorAll("[data-opening]")).toHaveLength(5)
  },
})

export const Editor = board.extend({
  name: "Opening editor",
  render: args => <BoardEditor {...args} />,
  parameters: { layout: "padded" },
  play: async ({ globals, canvas, canvasElement, args, userEvent }) => {
    if (!globals.exercise) return
    const circular = isCircular(args.shape)
    const dimension = (name: string) => (canvas.getByRole("spinbutton", { name }) as HTMLInputElement).valueAsNumber
    const width = dimension(circular ? "Board diameter (mm)" : "Board width (mm)")
    const height = circular ? width : dimension("Board height (mm)")
    if (width <= 0 || height <= 0 || args.radius < 0) {
      await expect(canvas.getByRole("alert")).toBeVisible()
      return
    }
    const board = await canvas.findByRole("img", { name: "Board outline and openings" })
    const fixed = args.shape === "Ring" ? 1 : args.shape === "Castellated" ? 16 : 0
    await expect(board).toHaveAttribute("viewBox", `0 0 ${width} ${height}`)
    await expect(board.querySelectorAll("[data-opening]")).toHaveLength(5 + fixed)
    await expect(canvas.queryByRole("button", { name: "Select board" })).toBeNull()
    await userEvent.click(canvas.getByRole("button", { name: "Add opening" }))
    await expect(canvasElement.querySelectorAll("[data-opening]")).toHaveLength(6 + fixed)
    await userEvent.click(canvas.getByRole("button", { name: "Remove opening" }))
    await expect(canvasElement.querySelectorAll("[data-opening]")).toHaveLength(5 + fixed)
    canvas.getByRole("button", { name: "Remove opening" }).blur()
  },
})

export const Profiles = meta.story({
  name: "Board shapes",
  parameters: examples,
  render: () => <Example title="Board shapes" description="These 11 presets illustrate common outlines. A closed SVG path can also define any custom contour.">
    <ProfileSamples />
  </Example>,
  play: async ({ canvasElement }) => {
    const boards = canvasElement.querySelectorAll("[data-pcb]")
    await expect(boards).toHaveLength(11)
    const edges = Array.from(boards, b => b.querySelector('clipPath[id$="-edge"]')!.id)
    await expect(new Set(edges).size).toBe(11)
    const ids = Array.from(canvasElement.querySelectorAll("defs [id]"), item => item.id)
    await expect(new Set(ids).size).toBe(ids.length)
    await expect(canvasElement.querySelectorAll('[data-opening="Castellation"]')).toHaveLength(16)
  },
})

export const Openings = meta.story({
  name: "Holes and cutouts",
  parameters: examples,
  render: () => <Example title="Holes and cutouts" description="Choose any of these 21 types in the opening editor. An edge slot crosses the outline. Breakaway rows use a series of individual drills.">
    <OpeningSamples />
  </Example>,
  play: async ({ canvasElement }) => {
    const kinds = Array.from(canvasElement.querySelectorAll("[data-opening]"), el => el.getAttribute("data-opening"))
    await expect([...new Set(kinds)]).toEqual(openingKinds)
    for (const board of canvasElement.querySelectorAll("[data-pcb]")) {
      const kind = board.querySelector("[data-opening]")!.getAttribute("data-opening")
      const closed = kind === "Blind via" || kind === "Tented via"
      const round = board.querySelectorAll('[data-opening="Mount"]').length
      const holes = board.querySelector('clipPath[id$="-cuts"] path')?.getAttribute("d")
      await expect(holes ? holes.split("M").length-2 : 0).toBe(round)
      await expect(board.querySelectorAll("mask path")).toHaveLength(closed ? 0 : board.querySelectorAll("[data-opening]").length-round)
    }
  },
})

export const Sections = meta.story({
  name: "Drill sections",
  parameters: examples,
  render: () => <Example title="Drill sections" description="The shaded material remains after drilling. Blind and tented vias keep the grid covered.">
    <DrillSections />
  </Example>,
})

export const Selection = meta.story({
  parameters: examples,
  render: () => <SelectionExample />,
  play: async ({ globals, canvas, canvasElement, userEvent }) => {
    if (!globals.exercise) return
    const board = canvas.getByRole("button", { name: "Select board" })
    const perimeter = canvasElement.querySelector("[data-perimeter]")
    await expect(perimeter).toHaveAttribute("stroke-width", "3")
    await userEvent.click(board)
    await expect(board).toHaveAttribute("aria-pressed", "true")
    await expect(perimeter).toHaveAttribute("stroke-width", "3.6")
    await expect(canvasElement.querySelectorAll("[data-plate-fill]")).toHaveLength(1)
    await userEvent.keyboard("{Escape}")
    await expect(board).toHaveAttribute("aria-pressed", "false")
    await userEvent.keyboard("{Enter}")
    await expect(board).toHaveAttribute("aria-pressed", "true")
    await userEvent.keyboard(" ")
    await expect(board).toHaveAttribute("aria-pressed", "false")
    await expect(canvasElement.querySelectorAll("[data-plate-fill]")).toHaveLength(0)
    board.blur()
  },
})

export const Zoom = meta.story({
  parameters: examples,
  render: () => <Example title="Zoom" description="The lip simplifies below 7 screen pixels across the tool. Below 2 pixels only the silhouette remains.">
    <ZoomSamples />
  </Example>,
  play: async ({ canvasElement }) => {
    const tiers = Array.from(canvasElement.querySelectorAll('[data-opening="Via"]'), el => el.getAttribute("data-tier"))
    await expect(tiers).toEqual(["silhouette", "silhouette", "simple", "full", "full"])
  },
})

export const Boards = meta.story({
  name: "Board layouts",
  parameters: examples,
  render: () => <Example title="Board layouts" description="Compare the eight assemblies. Turn off Show assembly to inspect the physical outline and openings.">
    <PCBPreview />
  </Example>,
  play: async ({ globals, canvas, canvasElement, userEvent }) => {
    if (!globals.exercise) return
    const toggle = canvas.getByRole("checkbox", { name: "Show assembly" })
    await waitFor(() => expect(canvasElement.querySelector("[data-daughter]")).toBeInTheDocument())
    await userEvent.click(toggle)
    const board = await canvas.findByRole("button", { name: "Select board" })
    const profile = canvas.getByRole("combobox", { name: "PCB profile" })
    const openings = () => canvasElement.querySelectorAll("[data-opening]")
    await expect(openings()).toHaveLength(8)
    await expect(board).toHaveAttribute("aria-pressed", "false")
    await userEvent.click(board)
    await expect(board).toHaveAttribute("aria-pressed", "true")
    await userEvent.selectOptions(profile, "Nucleo-F429ZI")
    await waitFor(() => expect(canvasElement.querySelectorAll('[data-opening="Edge slot"]')).toHaveLength(2))
    await expect(board).toHaveAttribute("aria-pressed", "false")
    await userEvent.selectOptions(profile, "Open746I-C")
    await waitFor(() => expect(openings()).toHaveLength(8))
    await userEvent.click(toggle)
    toggle.blur()
  },
})
