import { partTier } from "@/schematic/detail"
import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { turnedPrint, uprightMark } from "@/schematic/boards/marking"
import { GRID } from "@/schematic/grid"
import { transformerLeads, type MountedName } from "@/schematic/mounted-part"
import { partLayout } from "@/schematic/part-label"
import { caseFault, markingFault } from "@/schematic/part-standard"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { externalLabel } from "./label-controls"
import { defaultCase, mountedControls, mountedDefaults, mountedSettings, type MountedSample, type MountedSettings } from "./MountedControls"
import * as parts from "./MountedParts"

function mountedSample(name: MountedName, data: MountedSettings) {
  const { width, height = width, angle, mirror, color, caption, zoom } = data
  const cellPx = GRID * zoom / 100
  const scale = cellPx / MM_PER_CELL
  const tier = data.tier === "auto" ? partTier(name, cellPx) : data.tier
  const label = tier === "full" ? externalLabel(caption, data) : undefined
  const mark = { first: data.first ?? "", second: data.second ?? "", x: data.printX, y: data.printY, scale: data.printScale }
  const print = data.showPrint ? turnedPrint(uprightMark({ kind: name, width, height, angle, mirror }, 0, mark).print, data.printAngle) : undefined
  const { left, top, right, bottom } = partLayout(width, height, angle, label)
  const w = (right - left) * scale + 12
  const h = (bottom - top) * scale + 12
  const body = { width, angle, mirror, color, label, print, tier, name: label?.text || name }
  function drawing() {
    switch (name) {
      case "ElectrolyticCan": return <parts.ElectrolyticCan {...body} />
      case "ResistorArray": return <parts.ResistorArray {...body} height={height} pins={data.pins === 4 ? 4 : 8} />
      case "Transistor": return <parts.Transistor {...body} height={height} pins={data.pins === 6 ? 6 : 3} />
      case "Transformer": return <parts.Transformer {...body} height={height} resolveLeads={transformerLeads(width, height, cellPx)} />
      case "Crystal": return <parts.Crystal {...body} height={height} form={data.form ?? "SMD metal"} />
      case "Inductor": return <parts.Inductor {...body} height={height} core={data.core} />
      default: {
        const Part = parts[name]
        return <Part {...body} height={height} />
      }
    }
  }
  const viewport = { width: w, height: h, viewBox: `${left-6/scale} ${top-6/scale} ${w/scale} ${h/scale}` }
  return { viewport, part: drawing() }
}

function sourceAttributes(props: object, indent: string) {
  return Object.entries(props)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => {
      const literal = JSON.stringify(value, null, 2).replaceAll("\n", "\n" + indent)
      return `${indent}${key}={${literal}}`
    })
    .join("\n")
}

function sampleSource(name: MountedName, samples: ReturnType<typeof mountedSample>[]) {
  const indent = samples.length === 1 ? "    " : "      "
  const drawings = samples.map(({ viewport, part }) => [
    indent + "<svg",
    sourceAttributes(viewport, indent + "  "),
    indent + ">",
    indent + "  <" + name,
    sourceAttributes(part.props, indent + "    "),
    indent + "  />",
    indent + "</svg>",
  ].join("\n"))
  const body = drawings.length === 1 ? drawings[0] : ["    <>", ...drawings, "    </>"].join("\n")
  return `import { ${name} } from "@/components/field/MountedParts"

export function Example() {
  return (
${body}
  )
}`
}

type Case = [string, Partial<MountedSample>]

const gallery = "mx-auto flex max-w-3xl flex-wrap items-center justify-center gap-6 text-center text-xs tabular-nums"

export function mountedStories(name: MountedName, sample: MountedSample) {
  const defaults = { package: defaultCase(name, sample), ...mountedDefaults(sample) }
  const resolve = (args: MountedSettings) => mountedSample(name, mountedSettings(name, args, defaults))
  function Preview(args: MountedSettings) {
    const { viewport, part } = resolve(args)
    return <svg {...viewport}>{part}</svg>
  }
  function sampleFault({ width, height = width, pins, form, showPrint, first }: MountedSettings) {
    return caseFault(name, { width, height, pins, form })?.detail ?? markingFault(name, width, height, showPrint ? { first } : undefined)
  }
  function comparison(cases: Case[]) {
    const examples = cases.map(([title, changes]) => {
      const next = { ...sample, ...changes }
      const defaults = mountedDefaults(next)
      const settings = { ...defaults, ...changes, angle: defaults.angle, package: defaultCase(name, next) }
      return { title, settings }
    })
    const transform = () => sampleSource(name, examples.map(({ settings }) => resolve(settings)))
    return {
      parameters: { controls: { disable: true }, docs: { source: { transform } } },
      render: () => <div className={gallery}>
        {examples.map(({ title, settings }) => <figure key={title} className="grid justify-items-center gap-2">
          <div className="grid size-40 place-items-center">
            <Preview {...settings} />
          </div>
          <figcaption>{title}</figcaption>
        </figure>)}
      </div>,
      play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
        await expect(canvasElement.querySelectorAll(`[data-mounted-part="${name}"]`)).toHaveLength(cases.length)
        for (const [index, { settings }] of examples.entries()) {
          await expect(sampleFault(settings)).toBeUndefined()
          const part = canvasElement.querySelectorAll("[data-mounted-part]")[index]
          const { tier, showPrint, first, second } = settings
          await expect(part).toHaveAttribute("data-tier", tier === "auto" ? "full" : tier)
          const lines = showPrint && (tier === "full" || tier === "auto") ? [first, second].filter(Boolean) : []
          await expect(Array.from(part.querySelectorAll("[data-feature=print]"), node => node.textContent)).toEqual(lines)
        }
      },
    }
  }
  return {
    meta: { component: Preview, parameters: { controls: controlsFor(name) }, args: defaults, argTypes: mountedControls(name) },
    playground: {
      parameters: { docs: { source: {
        transform: (_code: string, { args }: { args: MountedSettings }) => sampleSource(name, [resolve(args)]),
      } } },
      play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
        const subject = canvasElement.querySelectorAll("[data-mounted-part]")
        await expect(subject).toHaveLength(1)
        await expect(subject[0]).toHaveAttribute("data-mounted-part", name)
        await expect(subject[0].querySelectorAll("[data-feature=case]")).toHaveLength(1)
      },
    },
    comparison,
    zoom: comparison([["Full", { tier: "full" }], ["Simple", { tier: "simple" }], ["Silhouette", { tier: "silhouette" }]]),
  }
}
