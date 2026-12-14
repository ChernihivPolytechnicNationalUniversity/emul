import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { EyeIcon, EyeOffIcon, RotateCcwIcon, XIcon } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import { Card, CardAction, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { formatSI } from "@/sim/units"
import { beamColour, type BeamSettings } from "./phosphor"
import { axisPair, DEFAULT_CHANNEL, DEFAULT_SCOPE, type ChannelOptions, type ScopeOptions, type TriggerOptions } from "./scope-options"
import type { ScopeChannel, ScopeMode } from "./Scope"

type Props = {
  options: ScopeOptions
  channels: ScopeChannel[]
  mode: ScopeMode
  onChange: (options: ScopeOptions) => void
  onMode: (mode: ScopeMode) => void
  onClose: () => void
}

const row = "flex items-center justify-between gap-2"
const divisions = Array.from({ length: 22 }, (_, i) => [1, 2, 5][i % 3] * 10 ** (Math.floor(i / 3) - 5))
const percent = (v: number) => Math.round(100 * v) + "%"
const times = (v: number) => Number(v.toFixed(2)) + "×"
const surfaces = { theme: "App theme", paper: "White", black: "Black", graphite: "Graphite", navy: "Navy" }
const panel = "flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain px-3 pt-1 pb-4 [&>*]:shrink-0"
const item = "h-7 flex-1 px-2 text-xs"

function Heading({ children }: { children: ReactNode }) {
  return (
    <>
      <Separator />
      <h4 className="text-xs font-medium text-muted-foreground">{children}</h4>
    </>
  )
}

function Range({ label, value, min, max, step, format, onChange }: { label: string; value: number; min: number; max: number; step: number; format: (v: number) => string; onChange: (v: number) => void }) {
  const id = useId()
  return (
    <Field className="gap-1.5">
      <div className={row}>
        <FieldLabel htmlFor={id} className="text-xs font-normal">
          {label}
        </FieldLabel>
        <FieldDescription className="text-xs tabular-nums">{format(value)}</FieldDescription>
      </div>
      <Slider id={id} aria-label={label} min={min} max={max} step={step} value={value} onValueChange={(v) => onChange(Array.isArray(v) ? v[0] : v)} />
    </Field>
  )
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId()
  return (
    <Field orientation="horizontal" className="justify-between">
      <FieldLabel htmlFor={id} className="text-xs font-normal">
        {label}
      </FieldLabel>
      <Switch id={id} size="sm" checked={checked} onCheckedChange={onChange} />
    </Field>
  )
}

function Choice<T extends string>({ label, value, items, onChange }: { label: string; value: T; items: { value: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className={row}>
      <span>{label}</span>
      <Select value={value} items={items} onValueChange={(v) => v !== null && onChange(v as T)}>
        <SelectTrigger size="sm" className="h-7 max-w-44 min-w-28 text-xs" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
          {items.map((i) => (
            <SelectItem key={i.value} value={i.value} className="text-xs">
              {i.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function Segmented<T extends string>({ label, value, items, onChange, itemClassName = item }: { label: string; value: T; items: { value: T; label: ReactNode }[]; onChange: (v: T) => void; itemClassName?: string }) {
  return (
    <ToggleGroup
      variant="outline"
      size="sm"
      spacing={0}
      className="w-full"
      aria-label={label}
      value={[value]}
      onValueChange={(v) => {
        const next = (v as T[])[0]
        if (next) onChange(next)
      }}
    >
      {items.map((i) => (
        <ToggleGroupItem key={i.value} value={i.value} className={itemClassName}>
          {i.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

function ChannelSelect({ label, channels, selected, onChange }: { label: string; channels: ScopeChannel[]; selected: string; onChange: (id: string) => void }) {
  return <Choice label={label} value={selected} items={channels.map((c, i) => ({ value: c.id, label: `CH${i + 1} · ${c.label}` }))} onChange={onChange} />
}

function Channels({ channels, options, onChange, mode }: Props) {
  const [selected, select] = useState("")
  const channel = channels.find((c) => c.id === selected) ?? channels[0]
  if (!channel) return <p className="text-muted-foreground">Place a probe (M) to configure a channel.</p>
  const display = options.inputs[channel.id] ?? DEFAULT_CHANNEL
  const update = (patch: Partial<ChannelOptions>, id = channel.id) => {
    const value = { ...(options.inputs[id] ?? DEFAULT_CHANNEL), ...patch }
    onChange({ ...options, inputs: { ...options.inputs, [id]: value } })
  }
  return (
    <>
      <div className="flex flex-col gap-0.5">
        {channels.map((c, i) => {
          const hidden = options.inputs[c.id]?.hidden
          return (
            <div key={c.id} className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={c.id === channel.id}
                onClick={() => select(c.id)}
                className="h-7 min-w-0 flex-1 justify-start gap-2 px-2 text-xs font-normal aria-pressed:bg-muted"
              >
                <span className="size-2.5 shrink-0 rounded-full ring-1 ring-foreground/10" style={{ background: c.color }} />
                <span className="font-medium">CH{i + 1}</span>
                <span className="truncate text-muted-foreground">{c.label}</span>
              </Button>
              {mode !== "xy" && (
                <Button variant="ghost" size="icon-xs" onClick={() => update({ hidden: !hidden }, c.id)} aria-label={(hidden ? "Show" : "Hide") + " CH" + (i + 1)}>
                  {hidden ? <EyeOffIcon /> : <EyeIcon />}
                </Button>
              )}
            </div>
          )
        })}
      </div>
      <Heading>CH{channels.indexOf(channel) + 1}</Heading>
      <div className={row}>
        <span>Colour</span>
        <div className="flex items-center gap-1">
          <label className="relative flex h-7 cursor-pointer items-center gap-2 rounded-md border border-input px-2 hover:bg-muted has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
            <span className="size-3 rounded-full ring-1 ring-foreground/10" style={{ background: channel.color }} />
            <span className="font-mono text-muted-foreground uppercase">{channel.color}</span>
            <input type="color" className="sr-only" aria-label="Channel colour" value={channel.color} onChange={(e) => update({ colour: e.currentTarget.value })} />
          </label>
          <Button variant="ghost" size="icon-xs" onClick={() => update(DEFAULT_CHANNEL)} aria-label={"Reset CH" + (channels.indexOf(channel) + 1)}>
            <RotateCcwIcon />
          </Button>
        </div>
      </div>
      <Choice
        label="Scale"
        value={display.volts === null ? "" : String(display.volts)}
        items={[{ value: "", label: "Auto" }, ...divisions.map((v) => ({ value: String(v), label: formatSI(v, "V", 0) + "/div" }))]}
        onChange={(v) => update({ volts: Number(v) || null })}
      />
      <Range label="Position" value={display.offset} min={-4} max={4} step={0.1} format={(v) => v.toFixed(1) + " div"} onChange={(offset) => update({ offset })} />
      {mode !== "xy" && <Range label="Intensity" value={display.intensity} min={0.1} max={2.5} step={0.05} format={percent} onChange={(intensity) => update({ intensity })} />}
    </>
  )
}

function Acquisition({ channels, mode, options, onChange, onMode }: Props) {
  const trigger = options.trigger
  const update = (patch: Partial<TriggerOptions>) => onChange({ ...options, trigger: { ...trigger, ...patch } })
  const pair = axisPair(channels, options.axes)
  const axis = (index: number, id: string) => {
    const ids = pair.map((c) => c.id)
    if (ids[1 - index] === id) ids[1 - index] = ids[index]
    ids[index] = id
    onChange({ ...options, axes: ids })
  }
  const source = channels.find((c) => c.id === trigger.source) ?? channels[0]
  return (
    <>
      <Segmented
        label="Display mode"
        value={mode}
        items={[
          { value: "sweep", label: "Sweep" },
          { value: "trigger", label: "Trig" },
          { value: "single", label: "Single" },
          { value: "xy", label: "XY" },
        ]}
        onChange={onMode}
      />
      {mode === "xy" ? (
        pair.length < 2 ? (
          <p className="text-muted-foreground">XY needs two channels.</p>
        ) : (
          <>
            <ChannelSelect label="X axis" channels={channels} selected={pair[0].id} onChange={(id) => axis(0, id)} />
            <ChannelSelect label="Y axis" channels={channels} selected={pair[1].id} onChange={(id) => axis(1, id)} />
          </>
        )
      ) : (
        <>
          {mode === "sweep" && <p className="text-muted-foreground">Trigger settings apply in Trig and Single.</p>}
          {source && <ChannelSelect label="Source" channels={channels} selected={source.id} onChange={(source) => update({ source })} />}
          <div className={row}>
            <span>Edge</span>
            <div className="w-44">
              <Segmented
                label="Trigger edge"
                value={trigger.falling ? "falling" : "rising"}
                items={[
                  { value: "rising", label: "Rising" },
                  { value: "falling", label: "Falling" },
                ]}
                onChange={(v) => update({ falling: v === "falling" })}
              />
            </div>
          </div>
          <Toggle label="Automatic level" checked={trigger.level === null} onChange={(auto) => update({ level: auto ? null : 0 })} />
          {trigger.level !== null && (
            <div className={row}>
              <span>Level</span>
              <Input
                type="number"
                aria-label="Trigger level, volts"
                className="h-7 w-28 text-right text-xs tabular-nums md:text-xs"
                step="any"
                defaultValue={trigger.level}
                onBlur={(e) => {
                  e.currentTarget.value = String(trigger.level)
                }}
                onChange={(e) => {
                  if (Number.isFinite(e.currentTarget.valueAsNumber)) update({ level: e.currentTarget.valueAsNumber })
                }}
              />
            </div>
          )}
          <Range label="Pre-trigger" value={trigger.pre} min={0} max={0.9} step={0.01} format={percent} onChange={(pre) => update({ pre })} />
        </>
      )}
    </>
  )
}

type Keys<T> = { [K in keyof BeamSettings]: BeamSettings[K] extends T ? K : never }[keyof BeamSettings]

export function ScopeSettings(props: Props) {
  const { options, channels, mode, onChange, onClose } = props
  const panelRef = useRef<HTMLDivElement>(null)
  const [floating, setFloating] = useState(0)
  // The compact dock can be shorter than two controls. Open above its
  // toolbar in that case, and beside the canvas in a large dock.
  useLayoutEffect(() => {
    const host = panelRef.current?.parentElement
    if (!host) return
    const measure = () => {
      const box = host.getBoundingClientRect()
      const room = Math.floor(box.top - 86)
      setFloating((box.height < 380 || box.width < 630) && room > box.height ? Math.min(690, room) : 0)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    window.addEventListener("resize", measure)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [])
  const settings = options.beam
  const overridden = mode !== "xy" && channels.length === 1 && channels[0].display?.colour
  const multiple = mode !== "xy" && channels.length > 1
  const moving = mode === "sweep" || mode === "xy"
  const update = (patch: Partial<BeamSettings>) => onChange({ ...options, beam: { ...settings, ...patch } })
  const swatch = (colour: BeamSettings["colour"]) => (
    <span
      className="size-2.5 shrink-0 rounded-full ring-1 ring-foreground/15"
      style={{
        background:
          colour === "probe" ? "conic-gradient(#ef4444 33%, #0ea5e9 33% 66%, #f59e0b 66%)" : beamColour({ ...settings, colour, autoHue: false }, "", false),
      }}
    />
  )
  const slider = (key: Exclude<Keys<number>, "factor">, label: string, min: number, max: number, step: number, format = percent) => (
    <Range label={label} value={settings[key]} min={min} max={max} step={step} format={format} onChange={(v) => update({ [key]: v })} />
  )
  const toggle = (key: Keys<boolean>, label: string) => <Toggle label={label} checked={settings[key]} onChange={(v) => update({ [key]: v })} />
  return (
    <Card
      ref={panelRef}
      role="complementary"
      aria-label="Oscilloscope settings"
      style={floating ? { height: floating } : undefined}
      className={cn(
        "absolute z-40 flex min-h-0 w-80 max-w-[calc(100%-0.75rem)] flex-col gap-3 py-3 text-xs shadow-md",
        floating ? "right-1.5 bottom-full mb-10" : "inset-y-1.5 right-1.5"
      )}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation()
          onClose()
        }
      }}
    >
      <CardHeader className="px-3">
        <CardTitle className="text-sm leading-7">Oscilloscope settings</CardTitle>
        <CardAction>
          <ButtonGroup>
            <Button variant="ghost" size="icon-sm" onClick={() => onChange(DEFAULT_SCOPE)} aria-label="Reset all oscilloscope settings" title="Reset all">
              <RotateCcwIcon />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close oscilloscope settings">
              <XIcon />
            </Button>
          </ButtonGroup>
        </CardAction>
      </CardHeader>
      <Tabs defaultValue="beam" className="min-h-0 flex-1">
        <TabsList aria-label="Oscilloscope controls" className="mx-3 shrink-0">
          <TabsTab value="beam">Beam</TabsTab>
          <TabsTab value="channels">Channels</TabsTab>
          <TabsTab value="signal">{mode === "xy" ? "Axes" : "Trigger"}</TabsTab>
          <TabsTab value="screen">Screen</TabsTab>
        </TabsList>
        <TabsPanel value="channels" className={panel}>
          <Channels {...props} />
        </TabsPanel>
        <TabsPanel value="signal" className={panel}>
          <Acquisition {...props} />
        </TabsPanel>
        <TabsPanel value="beam" className={panel}>
          {overridden ? (
            <div className={row}>
              <span className="text-muted-foreground">Colour set in Channels</span>
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  const id = channels[0].id
                  onChange({ ...options, inputs: { ...options.inputs, [id]: { ...options.inputs[id], colour: null } } })
                }}
              >
                Use beam colour
              </Button>
            </div>
          ) : multiple ? (
            <p className="text-muted-foreground">Each trace follows its probe colour.</p>
          ) : (
            <Segmented
              label="Phosphor colour"
              value={settings.colour}
              items={(["green", "amber", "blue", "probe", "custom"] as const).map((colour) => ({
                value: colour,
                label: (
                  <>
                    {swatch(colour)}
                    <span className="capitalize">{colour}</span>
                  </>
                ),
              }))}
              onChange={(colour) => update({ colour, autoHue: false })}
              itemClassName="h-11 min-w-0 flex-1 flex-col gap-1 px-0 text-[0.6875rem]"
            />
          )}
          {!multiple && !overridden && settings.colour === "custom" && (
            <>
              {slider("hue", "Hue", 0, 360, 1, (v) => v + "°")}
              {toggle("autoHue", "Cycle hue with simulation time")}
            </>
          )}
          {slider("intensity", "Intensity", 0.2, 2.5, 0.05)}
          {slider("focus", "Focus", 0.45, 1.6, 0.01, (v) => v.toFixed(2) + " px")}
          {slider("glow", "Glow", 0, 2.4, 0.05)}
          {moving && slider("persistence", "Persistence", 0.05, 1.5, 0.01, (v) => v.toFixed(2) + " × sweep")}
          <Heading>Phosphor</Heading>
          {slider("grain", "Grain", 0, 1, 0.01)}
          {moving && slider("shimmer", "Shimmer", 0, 1, 0.005, (v) => Number((100 * v).toFixed(1)) + "%")}
          {moving && !multiple && slider("amberShift", "Amber afterglow", 0, 1, 0.01)}
          {moving && slider("history", "Trail length", 0, 1, 0.01, (v) => (v === 1 ? "Full" : v === 0 ? "Spot only" : percent(v) + " of sweep"))}
          <div className="flex flex-col gap-1.5">
            <span>Interpolation</span>
            <Segmented
              label="Interpolation"
              value={String(settings.factor)}
              items={[
                { value: "1", label: "Lines" },
                { value: "4", label: "Lanczos ×4" },
                { value: "6", label: "Lanczos ×6" },
              ]}
              onChange={(v) => update({ factor: Number(v) as BeamSettings["factor"] })}
            />
          </div>
          {moving && (
            <>
              <Heading>Spot</Heading>
              {toggle("movingDot", "Show spot while running")}
              {toggle("idleDot", "Show spot on pause and Hold")}
              {slider("dotSize", "Spot size", 0.4, 5, 0.05, times)}
              {slider("dotGlow", "Spot brightness", 0, 4, 0.05)}
            </>
          )}
        </TabsPanel>
        <TabsPanel value="screen" className={panel}>
          {toggle("grid", "Show graticule")}
          {mode !== "xy" && <Toggle label="Separate vertical scales" checked={options.split} onChange={(split) => onChange({ ...options, split })} />}
          <Choice
            label="Background"
            value={settings.background}
            items={Object.entries(surfaces).map(([value, label]) => ({ value: value as BeamSettings["background"], label }))}
            onChange={(background) => update({ background })}
          />
          {settings.background !== "theme" && slider("opacity", "Background opacity", 0, 1, 0.01)}
          {slider("gain", "Voltage gain", -1, 4, 0.05, (v) => times(2 ** v))}
          {slider("zoom", "Zoom", 0.25, 4, 0.05, times)}
        </TabsPanel>
      </Tabs>
    </Card>
  )
}
