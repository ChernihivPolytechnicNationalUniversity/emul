import { controlsFor } from "@/docs/component-guides"
import { useState, type ReactNode } from "react"
import { expect } from "storybook/test"
import { GRID } from "@/schematic/grid"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import preview from "../../../.storybook/preview"
import { Joystick, type JoystickProps } from "./Joystick"
import { joystickAxes, joystickLegend, joystickTier, joystickTrace, joystickWidth, rotatedContact, type JoystickContact, type JoystickDirection, type JoystickRotation, type JoystickTier } from "./joystick-input"
import { contactTrace, openContacts, openDefaults } from "./joystick-open746"

type Controls = {
  direction: JoystickDirection
  capDiameterMm: number
  centerRadiusMm: number
  rotation: JoystickRotation
  arrows: boolean
  showLabels: boolean
  labelSizeMm: number
  labelGap: number
  upLabel: string
  rightLabel: string
  leftLabel: string
  downLabel: string
  bounce: boolean
  bounceMs: number
  cycle: number
  zoom: number
  detail: JoystickTier | "auto"
}

const contacts: JoystickContact[] = ["up", "right", "left", "down", "center"]
const marking = (contact: JoystickContact) => contact === "center" ? "CTR" : joystickAxes[contact].label
const localContact = (direction: JoystickDirection, rotation: JoystickRotation) => direction === "neutral" ? direction : rotatedContact(direction, -rotation)
const defaults: Controls = {
  direction: "neutral", capDiameterMm: 3.2, centerRadiusMm: 2,
  rotation: 0, arrows: true, showLabels: true, labelSizeMm: 2.32, labelGap: 0,
  upLabel: "A", rightLabel: "B", leftLabel: "C", downLabel: "D",
  bounce: true, bounceMs: 6, cycle: 1, zoom: 100, detail: "auto",
}
const labels = { neutral: "Neutral", up: "Up", right: "Right", left: "Left", down: "Down", center: "Centre" }
const cell = (zoom: number) => GRID * zoom / 100
const span = 19
const fieldSize = (zoom: number) => span * cell(zoom) / MM_PER_CELL

function Sample({ size, ...props }: JoystickProps & { size: number }) {
  const gap = props.showLabels && props.tier === "full" ? (props.labelGap ?? 0) : 0
  const width = props.tier === "full" ? joystickWidth(props) + 2 * gap : span
  return (
    <svg width={size * width / span} height={size * (span + 2 * gap) / span} viewBox={`${-width/2} ${-9.5-gap} ${width} ${span + 2 * gap}`} className="overflow-visible">
      <Joystick {...props} />
    </svg>
  )
}

type TraceArgs = Pick<Controls, "bounce" | "bounceMs" | "cycle"> & { contact: JoystickContact; trace?: typeof joystickTrace }

function Trace({ contact, edge, bounce, bounceMs, cycle, trace = joystickTrace }: TraceArgs & { edge: "press" | "release" }) {
  const flips = trace(contact, cycle, edge, bounce ? bounceMs : 0)
  const duration = +(1000 * (flips.at(-1) ?? 0)).toFixed(3)
  const title = edge === "press" ? "Press" : "Release"
  const closed = 6, open = 38
  let y = edge === "press" ? open : closed
  let path = `M0 ${y}`
  for (const t of [0, ...flips]) {
    y = y === open ? closed : open
    path += `H${10 + t * 1000 / bounceMs * 280}V${y}`
  }
  return <figure data-edge={edge} data-transitions={flips.length + 1}>
    <figcaption className="flex items-baseline justify-between gap-2">
      <span className="font-medium">{title}</span>
      <span className="text-muted-foreground">{flips.length ? `${flips.length + 1} edges in ${duration} ms` : "1 edge"}</span>
    </figcaption>
    <div className="mt-1 flex items-center gap-2">
      <div className="flex h-11 flex-col justify-between text-muted-foreground"><span>Closed</span><span>Open</span></div>
      <svg className="h-11 w-0 min-w-0 grow" viewBox="0 0 300 44" preserveAspectRatio="none" role="img"
        aria-label={`${title} of ${marking(contact)}, ${flips.length + 1} contact transitions, settles ${y === open ? "open" : "closed"}`}>
        <path d="M0 6H300M0 38H300M10 0V44M150 0V44M290 0V44" fill="none" stroke="var(--border)" vectorEffect="non-scaling-stroke" />
        <path d={path + "H300"} fill="none" stroke="var(--foreground)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  </figure>
}

function Waveforms(args: TraceArgs) {
  return <div className="grid gap-3 text-xs tabular-nums" data-contact={args.contact}>
    <Trace {...args} edge="press" />
    <Trace {...args} edge="release" />
    <div className="flex justify-between gap-1 text-muted-foreground"><span>Simulated contacts</span><span>0 to {args.bounceMs} ms</span></div>
  </div>
}

type Example = Controls & {
  trace?: typeof joystickTrace
  connection?: (contact: JoystickContact, closed: boolean) => ReactNode
}

function WorkingStick({
  direction, capDiameterMm, centerRadiusMm, rotation, arrows, showLabels, labelSizeMm, labelGap, upLabel, rightLabel, leftLabel, downLabel,
  bounce, bounceMs, cycle, zoom, detail, trace, connection,
}: Example) {
  const [pose, setPose] = useState(direction)
  const [contact, select] = useState<JoystickContact>(direction === "neutral" ? "center" : direction)
  const tier = detail === "auto" ? joystickTier(cell(zoom)) : detail
  const legends = { up: upLabel, right: rightLabel, left: leftLabel, down: downLabel }
  const caption = contact === "center" ? "CTR" : joystickLegend(contact, legends)
  const screen = (value: JoystickDirection) => value === "neutral" ? labels.neutral : labels[rotatedContact(value, rotation)]
  const act = (next: JoystickDirection) => {
    setPose(next)
    if (next !== "neutral") select(next)
  }
  const stick = <Sample direction={pose} tier={tier} size={fieldSize(zoom)} capDiameterMm={capDiameterMm} centerRadiusMm={centerRadiusMm}
          rotation={rotation} arrows={arrows} showLabels={showLabels} labelSizeMm={labelSizeMm} labelGap={labelGap} labels={legends} onChange={act} />
  if (!trace && !connection) return stick
  return <div className="mx-auto flex w-[min(48rem,calc(100vw-2rem))] max-w-full flex-wrap items-center justify-center gap-x-8 gap-y-4 bg-card p-3 text-xs text-card-foreground">
    <figure className="grid min-w-64 max-w-full justify-items-center gap-2 text-center">
      <div className="grid h-[270px] w-full min-w-0 place-items-center overflow-auto">
        {stick}
      </div>
      <figcaption className="grid gap-1">
        <output className="font-medium">{screen(pose)}</output>
        <span className="text-muted-foreground">Hold an arrow or press the centre</span>
      </figcaption>
    </figure>
    {(trace || connection) && <div className="grid min-w-0 flex-1 basis-64 gap-4">
      <div aria-live="polite" className="grid gap-1 border-b pb-3">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-medium">{screen(contact)}{caption && ` (${caption})`}</span>
          <span>{pose === "neutral" ? "Open" : "Closed"}</span>
        </div>
        {connection?.(contact, pose !== "neutral")}
      </div>
      <Waveforms contact={contact} trace={trace} bounce={bounce} bounceMs={bounceMs} cycle={cycle} />
    </div>}
  </div>
}

function Preview(args: Controls) {
  return <WorkingStick key={args.direction + args.rotation} {...args} direction={localContact(args.direction, args.rotation)}
    labelSizeMm={args.showLabels ? Math.max(1.2, Math.min(3.2, args.labelSizeMm)) : defaults.labelSizeMm}
    capDiameterMm={Math.max(2, Math.min(4, args.capDiameterMm))} centerRadiusMm={Math.max(1, Math.min(3, args.centerRadiusMm))}
    zoom={Math.max(10, Math.min(140, args.zoom))} />
}

const meta = preview.meta({
  title: "Field/Controls/Joystick",
  component: Preview,
  parameters: { controls: controlsFor("Joystick") },
  args: defaults,
  argTypes: {
    direction: { name: "Direction", description: "Start with a chosen contact held.", options: Object.keys(labels), control: { type: "select", labels } },
    capDiameterMm: { name: "Cap diameter (mm)", description: "Resize the handle without changing the press target.", control: { type: "number", min: 2, max: 4, step: .1 } },
    centerRadiusMm: { name: "Centre radius (mm)", description: "Set the minimum radius of the centre press target.", control: { type: "number", min: 1, max: 3, step: .1 } },
    rotation: { name: "Rotation (°)", description: "Turn the switch and its markings while keeping text upright.", options: [0, 90, 180, 270], control: "inline-radio" },
    arrows: { name: "Show arrows", description: "Show the direction markers at full detail.", control: "boolean" },
    showLabels: { name: "Show labels", description: "Show the four contact names at full detail.", control: "boolean" },
    labelGap: { name: "Label gap (mm)", if: { arg: "showLabels" }, description: "Move all four names away from the centre.", control: { type: "number", min: 0, max: 10, step: .05 } },
    labelSizeMm: { if: { arg: "showLabels" }, name: "Label size (mm)", description: "Set the font size of direction labels.", control: { type: "number", min: 1.2, max: 3.2, step: .01 } },
    upLabel: { if: { arg: "showLabels" }, name: "Up label", description: "Name the top contact before rotation.", control: "text" },
    rightLabel: { if: { arg: "showLabels" }, name: "Right label", description: "Name the right contact before rotation.", control: "text" },
    leftLabel: { if: { arg: "showLabels" }, name: "Left label", description: "Name the left contact before rotation.", control: "text" },
    downLabel: { if: { arg: "showLabels" }, name: "Down label", description: "Name the bottom contact before rotation.", control: "text" },
    bounce: { table: { disable: true } },
    bounceMs: { table: { disable: true } },
    cycle: { table: { disable: true } },
    zoom: { name: "Field zoom (%)", description: "Resize the joystick on the field grid.", control: { type: "range", min: 10, max: 140, step: 1 } },
    detail: { name: "Detail", description: "Follow the zoom level or keep one drawing.", options: ["auto", "full", "simple", "silhouette"], control: "inline-radio" },
  },
})

export const Playground = meta.story({
  play: async ({ globals, canvasElement, args, userEvent }) => {
    if (!globals.exercise) return
    const control = canvasElement.querySelector<SVGGElement>(".joystick")!
    await expect(control).toHaveAttribute("data-direction", localContact(args.direction, args.rotation))
    await expect(canvasElement).not.toHaveTextContent(/Open746|KEY JMP|JMP4|GPIO|P[DGIF]\d/)
    await expect(control.querySelector(".stick circle")).toHaveAttribute("r", String(args.capDiameterMm / 2))
    await expect(control).toHaveAttribute("data-center-radius", String(args.centerRadiusMm))
    if (args.direction !== "neutral") return
    control.focus()
    for (const [key, name] of [["ArrowUp", "up"], ["ArrowRight", "right"], ["ArrowLeft", "left"], ["ArrowDown", "down"], ["Space", "center"]] as const) {
      const contact = rotatedContact(name, -args.rotation)
      await userEvent.keyboard(`[${key}>]`)
      await expect(control).toHaveAttribute("data-direction", contact)
      await expect(canvasElement.querySelector("[data-edge]")).toBeNull()
      await userEvent.keyboard(`[/${key}]`)
      await expect(control).toHaveAttribute("data-direction", "neutral")
    }
    control.blur()
  },
})

const gallery = { controls: { disable: true } }

export const Contacts = meta.story({
  parameters: gallery,
  render: () => <div className="mx-auto flex max-w-4xl flex-wrap justify-center gap-2 bg-card p-3 text-center text-xs text-card-foreground">
    {contacts.map(contact => {
      return <figure key={contact} className="grid justify-items-center gap-2">
        <Sample direction={contact} tier="full" size={144} />
        <figcaption className="grid gap-1">
          <span className="font-medium">{labels[contact]} ({marking(contact)})</span>
        </figcaption>
      </figure>
    })}
  </div>,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll(".stick")).toHaveLength(5)
    await expect(canvasElement.querySelectorAll(".dir.hot")).toHaveLength(4)
    await expect(canvasElement.querySelectorAll(".stick.down")).toHaveLength(1)
  },
})

export const Bounce = meta.story({
  parameters: { controls: { include: ["Contact bounce", "Bounce limit (ms)", "Press number"] } },
  argTypes: {
    bounce: { table: { disable: false }, name: "Contact bounce", description: "Show repeated contact transitions on both edges.", control: "boolean" },
    bounceMs: { if: { arg: "bounce" }, table: { disable: false }, name: "Bounce limit (ms)", description: "Set the longest burst and the chart time scale.", control: { type: "number", min: .1, max: 50, step: .1 } },
    cycle: { if: { arg: "bounce" }, table: { disable: false }, name: "Press number", description: "Replay a different press and release for this contact.", control: { type: "number", min: 1, max: 100, step: 1 } },
  },
  render: ({ bounce, bounceMs = defaults.bounceMs, cycle = 1 }) =>
    <div className="w-[min(30rem,90vw)] bg-card p-4 text-card-foreground">
      <Waveforms contact="center" bounce={bounce} bounceMs={bounceMs} cycle={cycle} />
    </div>,
  play: async ({ canvasElement, args }) => {
    const traces = Array.from(canvasElement.querySelectorAll<HTMLElement>("[data-edge]"), node => Number(node.dataset.transitions))
    await expect(traces).toHaveLength(2)
    if (args.bounce && args.bounceMs === 6) await expect(traces.every(edges => edges >= 7 && edges % 2 === 1)).toBe(true)
    if (!args.bounce) await expect(traces).toEqual([1, 1])
  },
})

export const Zoom = meta.story({
  parameters: gallery,
  render: () => <div className="mx-auto flex max-w-3xl flex-wrap justify-center gap-3 bg-card p-4 text-xs text-card-foreground">
    {[100, 25, 10].map(zoom => {
      const tier = joystickTier(cell(zoom))
      return <figure key={zoom} className="grid justify-items-center gap-2">
        <div className="grid size-48 place-items-center"><Sample direction="right" tier={tier} size={fieldSize(zoom)} /></div>
        <figcaption className="capitalize">{tier} ({zoom}%)</figcaption>
      </figure>
    })}
  </div>,
  play: async ({ canvasElement }) => {
    const tiers = Array.from(canvasElement.querySelectorAll<HTMLElement>(".joystick"), node => node.dataset.tier)
    await expect(tiers).toEqual(["full", "simple", "silhouette"])
  },
})

function OpenExample() {
  const [removed, setRemoved] = useState<Partial<Record<JoystickContact, boolean>>>({})
  return <WorkingStick {...defaults} {...openDefaults} trace={contactTrace} connection={(contact, closed) => {
    const { link, pin, mcu } = openContacts[contact]
    return <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={!removed[contact]} className="accent-foreground"
            onChange={event => setRemoved({ ...removed, [contact]: !event.currentTarget.checked })} />
          KEY JMP ({link})
        </label>
        <span className="font-mono">{mcu} / {pin}</span>
      </div>
      <span className="text-muted-foreground">
        {removed[contact] ? "The pin is isolated from the switch." : closed ? "The switch grounds the pin." : "Enable a pull-up to read the released state."}
      </span>
    </>
  }} />
}

export const OpenBoard = meta.story({
  name: "Open746I-C",
  parameters: gallery,
  render: () => <OpenExample />,
  play: async ({ globals, canvas, canvasElement, userEvent }) => {
    if (!globals.exercise) return
    const link = canvas.getByRole("checkbox", { name: "KEY JMP (JMP4_5)" })
    await expect(canvasElement).toHaveTextContent("PI11 / P18-13")
    await userEvent.click(link)
    await expect(canvasElement).toHaveTextContent("isolated")
    const stick = canvasElement.querySelector<SVGGElement>(".joystick")!
    stick.focus()
    await userEvent.keyboard("[ArrowLeft>]")
    await expect(canvasElement).toHaveTextContent("PD4 / P12-8")
    await expect(canvasElement).toHaveTextContent("grounds the pin")
    await userEvent.keyboard("[/ArrowLeft][Space]")
    await expect(canvas.getByRole("checkbox", { name: "KEY JMP (JMP4_5)" })).not.toBeChecked()
    await userEvent.click(link)
    await expect(link).toBeChecked()
    stick.blur()
  },
})
