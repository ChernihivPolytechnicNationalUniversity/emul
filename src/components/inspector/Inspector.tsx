import type { EepromSnapshot } from "@/sim/digital"
import { FlashPanel } from "./FlashPanel"
import { docsLink } from "@/lib/docs-link"
import { isPaletteCategory } from "@/schematic/categories"
import { track } from "@/lib/analytics"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs"
import { PartTab } from "@/components/parts/PartTab"
import { flipFavourite, useQuickLists } from "@/components/palette/recents"
import type { HdlSnapshot } from "@/sim/hdl"
import { HC595_LINKS, HC595_OUTPUTS, shiftRegisterOfDef, type ShiftRegisterSnapshot } from "@/sim/hc595"
import { TTL_LINKS, ttlOfDef, type TtlSnapshot } from "@/sim/ttl"
import { BUZZER_KINDS, buzzerOfDef, type BuzzerSnapshot } from "@/sim/buzzer"
import { productById } from "@/sim/addressable/products"
import type { ClockStatus, PowerStatus } from "@/mcu/stm32f429"
import * as React from "react"
import { ChevronDownIcon, CodeIcon, CpuIcon, FlameIcon, FlipHorizontal2Icon, FlipVertical2Icon, RotateCcwIcon, RotateCwIcon, Trash2Icon, TriangleAlertIcon, UploadIcon, XIcon, StarIcon, BookOpenIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { KEYMAP, labelFor } from "@/lib/keymap"
import { chipById } from "@/mcu/chip"
import { avrChipById } from "@/mcu/avr/chip"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FirmwareDownload } from "@/components/code/FirmwareDownload"
import { ButtonGroup } from "@/components/ui/button-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Keys } from "@/lib/keys"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select"
import { rpChipById } from "@/mcu/rp2350/chip"
import { familyOf, variantChoices, type VariantChoice } from "@/schematic/families"
import { damageText } from "@/schematic/damage"
import { getDef, hdlModule } from "@/schematic/registry"
import { isHdlDef, isModified } from "@/schematic/hdl"
import type { FlipAxis, Turn } from "@/schematic/geometry"
import { partKey, type ComponentDef, type Damage, type PartState, type PlacedObject, type PropField } from "@/schematic/types"
import { gasModuleOf } from "@/sim/gas-module"
import { gasSensorProfile } from "@/sim/gas-sensor"
import { HCSR04_AIR, HCSR04_TARGET, sonarProfile } from "@/sim/hcsr04"
import { readCard } from "@/sim/model-card"
import type { ClockSource } from "@/mcu/periph/rcc"
import type { SimReadout } from "@/sim/use-simulation"
import { formatSI, showReading } from "@/sim/units"

/** "Run", "Sleep 97 %" (share of the time in WFI), "Stop (low-power regulator)", "Standby". */
function powerLabel(p: PowerStatus): string {
  switch (p.mode) {
    case "stop":
      return `Stop (${p.regulator} regulator)`
    case "standby":
      return "Standby"
    default:
      return p.asleep >= 0.995 ? "Sleep" : p.asleep < 0.005 ? "Run" : `Sleep ${Math.round(p.asleep * 100)} %`
  }
}
import { LiveReadings } from "./LiveReadings"
import { RangeEditor } from "./RangeEditor"
import { Ds18b20Panel } from "./Ds18b20Panel"
import { GasSensorPanel } from "./GasSensorPanel"
import { HcSr04Panel } from "./HcSr04Panel"
import { ModelCardEditor } from "./ModelCardEditor"
import { QuantityEditor } from "./QuantityEditor"
import { useSectionsOpen, type SectionsOpen } from "./collapsed-sections"
import { AddressablePanel } from "./AddressablePanel"
import { AddressField } from "./AddressField"

/** "PLL ← HSE 8 MHz clock", "HSI": the system clock source and what feeds the oscillator it hangs on. */
function clockLabel(c: ClockStatus): string {
  const src = (s: ClockSource | null) => (s ? `${formatSI(s.hz, "Hz", 4)} ${s.kind === "crystal" ? "crystal" : s.kind === "clock" ? "clock" : "bench"}` : "none")
  if (c.source === "HSE") return `HSE ${src(c.hse)}`
  if (c.source === "PLL") return `PLL ← ${c.pllSource === "HSE" ? `HSE ${src(c.hse)}` : c.pllSource}`
  return c.source === "MSI" ? "MSI" : "HSI 16 MHz"
}

type InspectorProps = Omit<React.ComponentProps<typeof Card>, "onChange"> & {
  /** How far down its offset parent the panel reaches (px), on every change of size; 0 once it is gone. */
  onReach?: (bottom: number) => void
  /** Currently selected objects; the panel edits a single one. */
  selected: PlacedObject[]
  /** Burnt components from the running simulation. */
  damage: Record<string, Damage>
  sim: SimReadout
  onChange: (id: string, patch: Record<string, string>) => void
  parts?: Record<string, PartState>
  onPart?: (object: string, part: string, patch: PartState) => void
  /** Swap the part for another variant of its family. */
  onVariant?: (id: string, defId: string) => void
  wiredPinsOf?: (id: string) => string[]
  onFirmware: (id: string, name: string, bytes: Uint8Array) => boolean
  /** The serial port behind a part (a board's USB bridge, a wired terminal), for its status line. */
  serialOf?: (object: string) => SerialSummary | undefined
  /** Open the Computer tab on that port. */
  onOpenSerial?: (id: string) => void
  /** Open the code panel on this board or chip. */
  onCode?: (id: string) => void
  onHdl?: (defId: string) => void
  onRotate: (turn: Turn) => void
  onFlip: (axis: FlipAxis) => void
  onDelete: () => void
}

/**
 * One part of the inspector under a heading that folds it away; `open` is how it starts until
 * someone folds it, `action` stays on the heading row, usable while the section is shut.
 */
function Section({ id, label, sections, open = true, action, children }: { id: string; label: string; sections: SectionsOpen; open?: boolean; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Collapsible data-slot="inspector-section" open={sections.isOpen(id, open)} onOpenChange={(open) => sections.setOpen(id, open)} className="group/section flex flex-col gap-2">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <CollapsibleTrigger className="-mx-1 flex items-center gap-1 rounded-sm px-1 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <ChevronDownIcon className="size-3.5 -rotate-90 transition-transform duration-200 ease-out group-data-open/section:rotate-0 motion-reduce:transition-none" />
          {label}
        </CollapsibleTrigger>
        {action}
      </div>
      <CollapsibleContent className="flex flex-col gap-2">{children}</CollapsibleContent>
    </Collapsible>
  )
}

type InspectorTab = "properties" | "part" | "readings"

/** The palette's star, on the part in the inspector: pin what is on the bench to the top of the palette. */
function PinStar({ defId, name }: { defId: string; name: string }) {
  const { favourites } = useQuickLists()
  const on = favourites.includes(defId)
  return (
    <Button variant="ghost" size="icon-sm" onClick={() => flipFavourite(defId)} aria-pressed={on} aria-label={on ? `Unpin ${name}` : `Pin ${name} to the palette`} title={on ? "Unpin from the palette" : "Pin to the top of the palette"}>
      <StarIcon className={on ? "fill-amber-400 text-amber-500" : undefined} />
    </Button>
  )
}

/** Under the part's name, as on its datasheet: who makes it, in what package. */
function maker(def: ComponentDef): string | undefined {
  const record = def.datasheet
  return record && "docs" in record ? [record.maker, record.package].filter(Boolean).join(" · ") : undefined
}

/** The tab stays as picked from one selected part to the next, for this page: comparing parts' datasheets is a walk across the bench. */
function useInspectorTab() {
  return React.useState<InspectorTab>("properties")
}

type SelectionActionProps = { name: string; keys: Keys; onClick: () => void; Icon: React.ComponentType; className?: string }

function SelectionAction({ name, keys, onClick, Icon, className }: SelectionActionProps) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon-sm" onClick={onClick} aria-label={name} aria-keyshortcuts={labelFor(keys)} data-action={name} className={cn("pointer-coarse:size-9", className)} />}>
        <Icon />
      </TooltipTrigger>
      <TooltipContent>
        {name} — {labelFor(keys)}
      </TooltipContent>
    </Tooltip>
  )
}

export function Inspector({ onReach, selected, damage, sim, onChange, parts, onPart, onVariant, wiredPinsOf, onFirmware, serialOf, onOpenSerial, onCode, onHdl, onRotate, onFlip, onDelete, className, ...props }: InspectorProps) {
  const sections = useSectionsOpen()
  const [tab, setTab] = useInspectorTab()
  const [card, setCard] = React.useState<HTMLDivElement | null>(null)
  const more = useMoreBelow(card, onReach)
  if (selected.length === 0) return null
  const object = selected.length === 1 ? selected[0] : null
  const def = object && getDef(object.def)
  const family = def ? familyOf(def.id) : undefined
  // Only variants a swap leaves every wire on: the same pins in the same places.
  const choices = def ? variantChoices(def.id) : []
  const open = sections.isOpen("panel")
  const readable = !!object && sim.live && !damage[object.id]?.fatal

  return (
    <Card ref={setCard} data-slot="inspector" className={cn("max-h-[calc(100%-6.75rem)] w-72 gap-4 overflow-y-auto py-4 shadow-md [scrollbar-width:thin]", !open && "py-3", className)} {...props}>
      <CardHeader className="px-4">
        {/* The name keeps the width: star and fold beside it, the bench tools in their own row below. */}
        <CardTitle className="truncate text-sm leading-7" title={def ? [object?.props?.ref, def.name].filter(Boolean).join(" · ") : `${selected.length} components`}>
          {def ? [object?.props?.ref, def.name].filter(Boolean).join(" · ") : `${selected.length} components`}
        </CardTitle>
        {open && def && maker(def) && <CardDescription className="col-span-2 -mt-1 text-xs">{maker(def)}</CardDescription>}
        <CardAction className="row-span-1">
          <ButtonGroup>
            {def && isPaletteCategory(def.category) && (
              <Button variant="ghost" size="icon-sm" nativeButton={false} aria-label="Pinout & examples" title="Pinout & examples" render={<a href={docsLink(def)} target="_blank" rel="noopener" onClick={() => track("docs-click", { place: "inspector", part: def.id })} />}>
                <BookOpenIcon />
              </Button>
            )}
            {def && <PinStar defId={def.id} name={def.name} />}
            <Button variant="ghost" size="icon-sm" onClick={() => sections.setOpen("panel", !open)} aria-label={open ? "Collapse the inspector" : "Expand the inspector"} aria-expanded={open}>
              <ChevronDownIcon className={cn("transition-transform duration-200 ease-out motion-reduce:transition-none", open && "rotate-180")} />
            </Button>
          </ButtonGroup>
        </CardAction>
        <ButtonGroup className="col-span-2 -ml-2">
          <SelectionAction name="Rotate counter-clockwise" keys={KEYMAP.rotateBack} onClick={() => onRotate(-1)} Icon={RotateCcwIcon} />
          <SelectionAction name="Rotate clockwise" keys={KEYMAP.rotate} onClick={() => onRotate(1)} Icon={RotateCwIcon} />
          <SelectionAction name="Mirror horizontally" keys={KEYMAP.flipHorizontal} onClick={() => onFlip("horizontal")} Icon={FlipHorizontal2Icon} />
          <SelectionAction name="Mirror vertically" keys={KEYMAP.flipVertical} onClick={() => onFlip("vertical")} Icon={FlipVertical2Icon} />
          <SelectionAction name="Delete" keys={KEYMAP.remove} onClick={onDelete} Icon={Trash2Icon} className="ml-auto text-destructive" />
        </ButtonGroup>
      </CardHeader>
      {open && object && def && (
        <CardContent className="flex flex-col gap-4 px-4">
          {damage[object.id] && (
            <Alert variant="destructive">
              <FlameIcon />
              <AlertTitle>{damage[object.id].fatal ? "Burnt out" : "Damaged"}</AlertTitle>
              <AlertDescription>
                {[damage[object.id], ...(damage[object.id].also ?? [])].map((d, i) => (
                  <span key={i}>
                    {damageText(def, d)}: now {d.fail === "short" ? "a short circuit" : "an open circuit"}.{" "}
                  </span>
                ))}
                {damage[object.id].fatal ? "The part is dead; fix the circuit and run again." : "The rest of the part still works; fix the circuit and run again."}
              </AlertDescription>
            </Alert>
          )}
          <Tabs value={tab === "readings" && !readable ? "properties" : tab} onValueChange={(v) => setTab(v as InspectorTab)}>
            <TabsList>
              <TabsTab value="properties">Properties</TabsTab>
              <TabsTab value="part">Part</TabsTab>
              {/* Nothing to read until the simulation runs (or once the part is burnt): the tab says so and stays shut. */}
              <TabsTab value="readings" disabled={!readable} title={readable ? undefined : damage[object.id]?.fatal ? "Burnt out: nothing to read" : "Run the simulation to read it"}>
                Readings
              </TabsTab>
            </TabsList>
            <TabsPanel value="properties" className="flex flex-col gap-4">
          {def.chip && (
            <FirmwarePanel object={object} chip={chipById(def.chip)?.name ?? avrChipById(def.chip)?.name ?? def.chip} sim={sim} sections={sections} onChange={onChange} onFirmware={onFirmware} onCode={onCode} />
          )}
          {serialOf?.(object.id) && (
            <Section id="terminal" label="Serial" sections={sections}>
              <SerialStatus summary={serialOf(object.id)!} live={sim.live} onOpen={onOpenSerial} />
            </Section>
          )}
          {def.id === "ds18b20" && (
            <Section id="sensor" label="Sensor" sections={sections}>
              <Ds18b20Panel object={object} sim={sim} onChange={(patch) => onChange(object.id, patch)} />
            </Section>
          )}
          {sonarProfile(def.id) && onPart && (
            <Section id="sensor" label="Sensor" sections={sections}>
              <HcSr04Panel object={object} profile={sonarProfile(def.id)!} sim={sim} state={parts?.[partKey(object.id, HCSR04_TARGET)]} air={parts?.[partKey(object.id, HCSR04_AIR)]} onPart={(patch) => onPart(object.id, HCSR04_TARGET, patch)} onAir={(patch) => onPart(object.id, HCSR04_AIR, patch)} />
            </Section>
          )}
          {(gasSensorProfile(def.id) || gasModuleOf(def.id)) && (
            <Section id="sensor" label="Sensor" sections={sections}>
              <GasSensorPanel object={object} sim={sim} />
            </Section>
          )}
          {def.id === "eeprom-24c" && (
            <Section id="memory" label="Memory" sections={sections}>
              <EepromPanel object={object} sim={sim} />
            </Section>
          )}
          {def.flashChip && (
            <Section id="memory" label="Memory" sections={sections}>
              <FlashPanel object={object} sim={sim} />
            </Section>
          )}
          {shiftRegisterOfDef(def.id) && (
            <Section id="outputs" label="Outputs" sections={sections}>
              <ShiftRegisterPanel object={object} sim={sim} />
            </Section>
          )}
          {ttlOfDef(def.id) && (
            <Section id="logic" label="Logic" sections={sections}>
              <TtlPanel object={object} sim={sim} />
            </Section>
          )}
          {buzzerOfDef(def.id) && (
            <Section id="sound" label="Sound" sections={sections}>
              <BuzzerPanel object={object} sim={sim} />
            </Section>
          )}
          {productById(def.id) && (
            <Section id="leds" label="LEDs" sections={sections}>
              <AddressablePanel objectId={object.id} sim={sim} />
            </Section>
          )}
          {isHdlDef(def.id) && (
            <Section id="hdl" label="HDL" sections={sections}>
              <HdlInfo defId={def.id} sim={sim} objectId={object.id} onHdl={onHdl} />
            </Section>
          )}
          <Section id="properties" label="Properties" sections={sections}>
            <FieldGroup className="gap-4">
              {family && onVariant && choices.length > 1 && <VariantEditor choices={choices} value={def.id} wired={wiredPinsOf?.(object.id) ?? []} onChange={(v) => onVariant(object.id, v)} />}
              {def.prefix && (
                <PropEditor
                  field={{ key: "ref", label: "Designator", type: "text", placeholder: `${def.prefix}1` }}
                  value={object.props?.ref ?? ""}
                  onChange={(v) => onChange(object.id, { ref: v })}
                />
              )}
              <PropEditors fields={def.fields?.filter((f) => !ofGraph(f))} object={object} def={def} onChange={onChange} />
              <AddressField def={def} object={object} />
              <Field data-slot="orientation">
                <FieldLabel>Orientation</FieldLabel>
                <FieldDescription className="tabular-nums">{`Rotated ${object.rotation ?? 0}°${object.mirror ? " · mirrored" : ""}`}</FieldDescription>
              </Field>
            </FieldGroup>
          </Section>
          {def.fields?.some(ofGraph) && (
            <Section id="graph-model" label="Graph model" sections={sections} open={false}>
              <FieldDescription className="text-xs">For the Graph tab and the DC operating point. On the running bench this part switches at once.</FieldDescription>
              <FieldGroup className="gap-4">
                <PropEditors fields={def.fields.filter(ofGraph)} object={object} def={def} onChange={onChange} />
              </FieldGroup>
            </Section>
          )}
            </TabsPanel>
            <TabsPanel value="part">
              <PartTab def={def} />
            </TabsPanel>
            <TabsPanel value="readings">
              {sim.live && !damage[object.id]?.fatal ? (
                <LiveReadings object={object} sim={sim} />
              ) : (
                <p className="text-xs text-muted-foreground">{damage[object.id]?.fatal ? "Burnt out: nothing to read." : "Run the simulation to read its voltages and currents."}</p>
              )}
            </TabsPanel>
          </Tabs>
        </CardContent>
      )}
      {/* More below the fold: a fade over the bottom edge says so (a Mac hides the scroll bar until you scroll). */}
      {more && <div aria-hidden className="pointer-events-none sticky -bottom-4 z-10 -mt-12 h-12 shrink-0 bg-linear-to-t from-card from-25% to-transparent" />}
    </Card>
  )
}

function VariantEditor({ choices, value, wired, onChange }: { choices: VariantChoice[]; value: string; wired: string[]; onChange: (v: string) => void }) {
  const id = React.useId()
  const [asked, setAsked] = React.useState<VariantChoice | null>(null)
  const same = choices.filter((c) => !c.rewires)
  const other = choices.filter((c) => c.rewires)
  const pick = (v: string) => {
    const c = choices.find((x) => x.id === v)
    if (!c || c.id === value) return
    if (c.rewires && wired.length > 0) setAsked(c)
    else onChange(c.id)
  }
  const item = (c: VariantChoice) => (
    <SelectItem key={c.id} value={c.id} title={c.rewires ? "Other pins: the part's wires are removed" : undefined}>
      <span className="flex w-full items-center justify-between gap-2">
        {c.label}
        {c.rewires && wired.length > 0 && <span className="text-xs text-muted-foreground">removes wires</span>}
      </span>
    </SelectItem>
  )
  return (
    <Field>
      <FieldLabel htmlFor={id}>Variant</FieldLabel>
      <Select value={value} items={choices.map((c) => ({ value: c.id, label: c.label }))} onValueChange={(v) => v !== null && pick(String(v))}>
        <SelectTrigger id={id} size="sm" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {same.map(item)}
          {other.length > 0 && (
            <>
              {same.length > 0 && <SelectSeparator />}
              <SelectGroup>
                <SelectLabel>Other pins</SelectLabel>
                {other.map(item)}
              </SelectGroup>
            </>
          )}
        </SelectContent>
      </Select>
      <Dialog open={asked !== null} onOpenChange={(open) => !open && setAsked(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{`Switch to ${asked?.label ?? ""}?`}</DialogTitle>
            <DialogDescription>{`Its pins are not where these are, so the wires on ${wired.join(", ")} will be removed. Undo brings them back.`}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsked(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (asked) onChange(asked.id)
                setAsked(null)
              }}
            >
              Switch and remove wires
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Field>
  )
}

/** Whether only the graph's analyses take a setting. */
const ofGraph = (f: PropField) => "graph" in f && !!f.graph

/** Editors for some of a part's settings. A SPICE model card that can be read stands for the figures beside it. */
function PropEditors({ fields = [], object, def, onChange }: { fields?: PropField[]; object: PlacedObject; def: ComponentDef; onChange: InspectorProps["onChange"] }) {
  const props = { ...def.defaults, ...object.props }
  const replaced = fields.some((f) => f.type === "model" && typeof (readCard(props[f.key], f.card) ?? "") !== "string")
  return fields.map((f) => <PropEditor key={`${object.id} ${f.key}`} field={f} value={props[f.key] ?? ""} props={props} disabled={replaced} onChange={(v) => onChange(object.id, { [f.key]: v })} />)
}

function PropEditor({ field, value, props = {}, disabled, onChange }: { field: PropField; value: string; props?: Record<string, string>; disabled?: boolean; onChange: (v: string) => void }) {
  const id = React.useId()
  switch (field.type) {
    case "text":
      return (
        <Field>
          <FieldLabel htmlFor={id}>{field.label}</FieldLabel>
          <Input id={id} value={value} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} className="h-8" />
        </Field>
      )
    case "quantity":
      return <QuantityEditor field={field} value={value} props={props} disabled={disabled} onChange={onChange} id={id} />
    case "model":
      return <ModelCardEditor field={field} value={value} onChange={onChange} id={id} />
    case "select":
      return (
        <Field>
          <FieldLabel htmlFor={id}>{field.label}</FieldLabel>
          <Select
            value={value}
            items={field.options.map((o) => ({ value: o.value, label: o.label }))}
            onValueChange={(v) => v !== null && onChange(String(v))}
          >
            <SelectTrigger id={id} size="sm" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {field.options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )
    case "range":
      return <RangeEditor field={field} value={value} onChange={onChange} id={id} />
  }
}

/**
 * Firmware for the board's MCU: an ELF/HEX/BIN straight from the toolchain, kept in the
 * document so a saved schematic carries its program. While the simulation runs, the panel
 * shows where the core is.
 */
/**
 * Serial terminal: what came in on RX, and a line to send out on TX. Enter sends the line with
 * CR LF, the way a PC terminal does.
 */
/** What the Inspector shows of a part's serial port; the stream itself lives in the Computer tab. */
export type SerialSummary = {
  id: string
  /** COM3… */
  name: string
  kind: "port" | "terminal"
  plugged: boolean
  /** The PC has it open (a wired terminal always listens). */
  open: boolean
  baud: number
  frame: string
  rxBytes: number
  txBytes: number
  framing: number
  parity: number
  breaks: number
  /** The last line received, as the Computer tab shows it. */
  last: string | null
}

/**
 * A part's serial line at a glance: which port it is, whether anything is coming, the last line,
 * and the way into the Computer tab. The settings that belong to the part (a terminal's baud, frame,
 * inversion and encoding) are its properties above; a board's port is set from the Computer tab.
 */
function SerialStatus({ summary: s, live, onOpen }: { summary: SerialSummary; live: boolean; onOpen?: (id: string) => void }) {
  return (
    <div className="flex flex-col gap-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span>
          <span className="font-medium">{s.name}</span>{" "}
          <span className="text-muted-foreground">
            {s.baud} {s.frame}
            {!s.plugged ? " · unplugged" : !s.open ? " · closed" : ""}
          </span>
        </span>
        <LineErrors framing={s.framing} parity={s.parity} breaks={s.breaks} />
      </div>
      <div className="font-mono text-[0.6875rem] text-muted-foreground tabular-nums">
        RX {s.rxBytes} B · TX {s.txBytes} B
      </div>
      <div className="truncate rounded-md border bg-muted/30 px-2 py-1 font-mono text-[0.6875rem]" title={s.last ?? undefined}>
        {s.last ?? <span className="text-muted-foreground">{!live ? "Run the simulation to see what arrives." : !s.open ? "The PC has not opened the port." : "Nothing received yet."}</span>}
      </div>
      <Button size="sm" variant="outline" className="h-7" onClick={() => onOpen?.(s.id)}>
        Open {s.name} in Computer
        <span className="ml-auto text-muted-foreground">{labelFor(KEYMAP.computer)}</span>
      </Button>
    </div>
  )
}

/** What went wrong on the line since its settings last changed: frames the receiver threw away, and breaks. */
function LineErrors({ framing, parity, breaks }: { framing: number; parity: number; breaks: number }) {
  const parts = [framing && `${framing} framing`, parity && `${parity} parity`].filter(Boolean)
  if (!parts.length && !breaks) return null
  return (
    <span className="flex gap-2">
      {parts.length > 0 && <span className="text-destructive">{parts.join(", ")} errors</span>}
      {breaks > 0 && <span className="text-muted-foreground">{breaks} break{breaks > 1 ? "s" : ""}</span>}
    </span>
  )
}

/** Hex dump of a 24Cxx's contents, straight from the model. */
function EepromPanel({ object, sim }: { object: PlacedObject; sim: SimReadout }) {
  const snap = sim.digital(object.id) as EepromSnapshot | undefined
  const rows: string[] = []
  if (snap) {
    const width = 8 // fits the inspector's width with the ASCII column
    for (let a = 0; a < snap.size; a += width) {
      const chunk = snap.bytes.slice(a, a + width)
      const hex = chunk.map((b) => b.toString(16).padStart(2, "0")).join(" ")
      const ascii = chunk.map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : "·")).join("")
      rows.push(`${a.toString(16).padStart(4, "0")}  ${hex.padEnd(width * 3 - 1)}  ${ascii}`)
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">
          {object.props?.value ?? "24C02"} · address 0x{(snap?.address ?? 0x50).toString(16)}
          {snap ? ` · ${snap.writes} bytes written` : ""}
        </span>
        {snap && snap.busyUntil > sim.time && <span className="text-muted-foreground">write cycle…</span>}
      </div>
      <pre className="h-48 overflow-auto rounded-md border bg-muted/30 px-2 py-1.5 font-mono text-[10.5px] leading-snug">
        {rows.length ? rows.join("\n") : <span className="text-muted-foreground">Run the simulation to see the contents.</span>}
      </pre>
    </div>
  )
}

const VCC_GND_RATING = 0.07

function ShiftRegisterPanel({ object, sim }: { object: PlacedObject; sim: SimReadout }) {
  const snap = sim.digital(object.id) as ShiftRegisterSnapshot | undefined
  if (!sim.live || !snap) return <div className="text-xs text-muted-foreground">Run the simulation to see the registers.</div>
  const supply = Math.max(0, ...sim.readings(object.id).filter((r) => r.kind === "R" && (r.element === HC595_LINKS.vcc || r.element === HC595_LINKS.gnd)).map((r) => Math.abs(r.current)))
  const row = (name: string, value: number, dim: boolean) => (
    <div className="contents">
      <span className="text-muted-foreground">{name}</span>
      {HC595_OUTPUTS.map((q, k) => (
        <span key={q} className={cn("rounded-sm text-center font-mono tabular-nums", (value >> k) & 1 ? "bg-foreground text-background" : "bg-muted", dim && "opacity-50")}>
          {(value >> k) & 1}
        </span>
      ))}
    </div>
  )
  return (
    <div className="flex flex-col gap-2">
      <div className="text-xs text-muted-foreground">
        {snap.part} · VCC {formatSI(snap.vcc, "V")} · {!snap.powered ? "unpowered" : snap.enabled ? "outputs on" : "outputs off (/OE high)"}
      </div>
      <div className="grid grid-cols-[auto_repeat(8,minmax(0,1fr))] gap-x-1 gap-y-1 text-[10.5px]">
        <span />
        {HC595_OUTPUTS.map((q) => (
          <span key={q} className="text-center text-muted-foreground">
            {q}
          </span>
        ))}
        {row("Shift", snap.shift, !snap.powered)}
        {row("Latch", snap.storage, !snap.powered || !snap.enabled)}
      </div>
      {supply > VCC_GND_RATING && (
        <Alert variant="destructive">
          <TriangleAlertIcon />
          <AlertTitle>Over the package rating</AlertTitle>
          <AlertDescription>{`${formatSI(supply, "A")} through VCC or GND; the datasheet allows ${formatSI(VCC_GND_RATING, "A")} for all outputs together.`}</AlertDescription>
        </Alert>
      )}
      {snap.warnings.map((w) => (
        <Alert key={w}>
          <TriangleAlertIcon />
          <AlertDescription>{w}</AlertDescription>
        </Alert>
      ))}
    </div>
  )
}

/** A pin's level as the chip has it: 1, 0, or Z for an output that drives nothing (an open collector off, no supply). */
function TtlLevel({ label, level, open }: { label: string; level: boolean | null; open?: boolean }) {
  return (
    <div className="contents">
      <span className="truncate font-mono text-muted-foreground">{label}</span>
      <span
        title={open ? "Not connected: reads high" : undefined}
        className={cn("rounded-sm text-center font-mono tabular-nums", level ? "bg-foreground text-background" : "bg-muted", level === null && "text-muted-foreground", open && "opacity-50")}
      >
        {level === null ? "Z" : level ? "1" : "0"}
      </span>
    </div>
  )
}

/** A 74LS chip: what it holds, its pins as it reads and drives them, its supply current and its warnings. */
function TtlPanel({ object, sim }: { object: PlacedObject; sim: SimReadout }) {
  const snap = sim.digital(object.id) as TtlSnapshot | undefined
  if (!sim.live || !snap) return <div className="text-xs text-muted-foreground">Run the simulation to see the pins.</div>
  const icc = Math.abs(sim.readings(object.id).find((r) => r.kind === "R" && r.element === TTL_LINKS.vcc)?.current ?? 0)
  const outputs = snap.outputs.filter((o) => !snap.inputs.some((i) => i.pin === o.pin))
  return (
    <div className="flex flex-col gap-2">
      <div className="text-xs text-muted-foreground">
        {snap.part} · VCC {formatSI(snap.vcc, "V")} · {snap.powered ? `ICC ${showReading(icc, "A")}` : "unpowered"}
      </div>
      {snap.state.length > 0 && (
        <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
          {snap.state.map((r) => (
            <React.Fragment key={r.label}>
              <span className="text-muted-foreground">{r.label}</span>
              <span className="font-mono tabular-nums">{r.value}</span>
            </React.Fragment>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-x-4 text-[10.5px]">
        <div className="grid grid-cols-[minmax(0,1fr)_1.5rem] content-start gap-x-1 gap-y-0.5">
          {snap.inputs.map((p) => (
            <TtlLevel key={p.pin} label={p.label} level={p.level} open={p.open} />
          ))}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_1.5rem] content-start gap-x-1 gap-y-0.5">
          {outputs.map((p) => (
            <TtlLevel key={p.pin} label={p.label} level={snap.powered ? p.level : null} />
          ))}
        </div>
      </div>
      {snap.warnings.map((w) => (
        <Alert key={w}>
          <TriangleAlertIcon />
          <AlertDescription>{w}</AlertDescription>
        </Alert>
      ))}
    </div>
  )
}

const decibels = (db: number) => `${db.toFixed(1)} dB(A)`
const hertz = (hz: number | null) => (hz === null ? "no steady tone" : formatSI(hz, "Hz", 3))

function BuzzerPanel({ object, sim }: { object: PlacedObject; sim: SimReadout }) {
  const snap = sim.digital(object.id) as BuzzerSnapshot | undefined
  if (!sim.live || !snap) return <div className="text-xs text-muted-foreground">Run the simulation to hear it.</div>
  const rows: [string, string][] = [["State", snap.state]]
  if (snap.level !== null) rows.push(["Level at 10 cm", decibels(snap.level)], ["Tone", hertz(snap.tone)])
  else if (snap.heard) rows.push(["Last heard", `${hertz(snap.heard.tone)}, ${decibels(snap.heard.level)}`])
  rows.push([snap.kind === "magnetic" ? "Coil voltage" : snap.kind === "piezo" ? "Drive, peak to peak" : "Supply", formatSI(snap.drive, "V", 3)])
  return (
    <div className="flex flex-col gap-2">
      <div className="text-xs text-muted-foreground">
        {snap.name} · {BUZZER_KINDS[snap.kind]}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        {rows.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {snap.warnings.map((w) => (
        <Alert key={w}>
          <TriangleAlertIcon />
          <AlertDescription>{w}</AlertDescription>
        </Alert>
      ))}
    </div>
  )
}

function HdlInfo({ defId, objectId, sim, onHdl }: { defId: string; objectId: string; sim: SimReadout; onHdl?: (defId: string) => void }) {
  const module = hdlModule(defId)
  const state = sim.digital(objectId) as HdlSnapshot | undefined
  if (!module) return null
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <div className="text-xs font-medium text-muted-foreground">{module.netlist?.language === "verilog" ? "Verilog" : "VHDL"}</div>
        {onHdl && (
          <Button variant="outline" size="xs" onClick={() => onHdl(defId)}>
            <CodeIcon />
            Source…
          </Button>
        )}
      </div>
      <div className="text-xs text-muted-foreground">
        {module.netlist ? `${module.netlist.top}: ${module.netlist.ports.length} ports, ${module.netlist.cells.length} cells` : "Not built"}
        {isModified(module) && module.netlist && " · edited since the build"}
      </div>
      {sim.live && state && state.floating.length > 0 && (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>Inputs not connected</AlertTitle>
          <AlertDescription>
            {state.floating.join(", ")} read as 0. Tie each to a level (ground, the supply, a logic state) so the design sees what you mean.
          </AlertDescription>
        </Alert>
      )}
      {state?.oscillating && (
        <Alert variant="destructive">
          <TriangleAlertIcon />
          <AlertTitle>Does not settle</AlertTitle>
          <AlertDescription>A combinational loop keeps toggling: the outputs hold their last values.</AlertDescription>
        </Alert>
      )}
    </div>
  )
}

function FirmwarePanel({ object, chip, sim, sections, onChange, onFirmware, onCode }: { object: PlacedObject; chip: string; sim: SimReadout; sections: SectionsOpen; onChange: InspectorProps["onChange"]; onFirmware: InspectorProps["onFirmware"]; onCode?: (id: string) => void }) {
  const input = React.useRef<HTMLInputElement>(null)
  const name = object.props?.firmware
  const data = object.props?.firmwareData
  const size = data ? Math.floor((data.length * 3) / 4) : 0
  const status = sim.mcu(object.id)

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    // An image from elsewhere, built from nothing on the board: the debugger asks for its sources.
    onFirmware(object.id, file.name, new Uint8Array(await file.arrayBuffer()))
  }

  return (
    <Section
      id="firmware"
      label="Firmware"
      sections={sections}
      action={
        <ButtonGroup>
          {onCode && (
            <Button variant="outline" size="xs" onClick={() => onCode(object.id)} title={`Source code (${labelFor(KEYMAP.code)})`}>
              <CodeIcon />
              Code…
            </Button>
          )}
          <Button variant="outline" size="xs" onClick={() => input.current?.click()}>
            <UploadIcon />
            {data ? "Replace" : "Load…"}
          </Button>
          {data && (
            <Button variant="outline" size="icon-xs" aria-label="Remove firmware" onClick={() => onChange(object.id, { firmware: "", firmwareData: "", firmwareBuild: "", firmwareDebug: "" })}>
              <XIcon />
            </Button>
          )}
        </ButtonGroup>
      }
    >
      <input ref={input} type="file" accept=".elf,.hex,.bin,.axf,.out,.uf2" className="hidden" onChange={onFile} />
      {data ? (
        <div className="flex flex-col gap-1.5 rounded-md border bg-muted/30 px-2.5 py-2 text-xs">
          <div className="flex items-center gap-1.5 font-mono">
            <CpuIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{name}</span>
            <span className="ml-auto shrink-0 text-muted-foreground">{formatSI(size, "B", 3)}</span>
            <FirmwareDownload board={object} />
          </div>
          {status && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
              <dt className="text-muted-foreground">Core</dt>
              <dd className={cn("text-right font-mono", (status.halted || (!status.powered && !status.heldInReset)) && "text-destructive")}>{!status.powered && !status.halted ? (status.heldInReset ? "in reset" : "no power") : status.halted ? "halted" : status.waiting ? status.waiting.state : status.running ? "running" : "stopped"}</dd>
              <dt className="text-muted-foreground">SYSCLK</dt>
              <dd className="text-right font-mono tabular-nums" title="System clock source; HSE/LSE come from the crystal or oscillator wired to the OSC pins (a board brings its own)">
                {status.sysclk ? `${formatSI(status.sysclk, "Hz", 4)} · ${status.labels?.clock ?? clockLabel(status.clock)}` : "—"}
              </dd>
              {status.labels?.fuses && (
                <>
                  <dt className="text-muted-foreground">Fuses</dt>
                  <dd className="text-right font-mono tabular-nums" title="Low, high, extended fuse bytes (hex) in effect now: the .fuse section of the image, overridden by the fields below; the lock byte when any lock bit is programmed">
                    {status.labels.fuses}
                  </dd>
                </>
              )}
              <dt className="text-muted-foreground">PC</dt>
              <dd className="text-right font-mono tabular-nums">0x{status.pc.toString(16).padStart(8, "0")}</dd>
              <dt className="text-muted-foreground">Time</dt>
              <dd className="text-right font-mono tabular-nums">{formatSI(status.time, "s", 4)}</dd>
              <dt className="text-muted-foreground">Instructions</dt>
              <dd className="text-right font-mono tabular-nums">{status.instructions.toLocaleString()}</dd>
              <dt className="text-muted-foreground">Runs</dt>
              <dd
                className="text-right font-mono"
                title={
                  status.host === "worker (pipelined)"
                    ? "The core runs on its own CPU thread one step (20 µs) ahead of the circuit solver: pad and pin levels cross with 20 µs of latency"
                    : status.host === "worker (in step)"
                      ? "The core runs on its own CPU thread, waiting for the solver each step while a digital part on its nets answers its edges"
                      : "The core runs in the solver's thread (no cross-origin isolation, or in lockstep with another core on a shared net)"
                }
              >
                {status.host}
              </dd>
              {/* Always a row, so a core that stops and starts does not make the panel jump. */}
              <dt className="text-muted-foreground">Power</dt>
              <dd className="text-right font-mono tabular-nums" title="Datasheet typical for the mode and clock, not a measurement of what the code does">
                {status.running && status.powered ? `${status.labels?.power ?? powerLabel(status.power)} · ≈${formatSI(status.power.current, "A", 2)}` : "—"}
              </dd>
              {status.resets > 0 && (
                <>
                  <dt className="text-muted-foreground">Resets</dt>
                  <dd className="text-right font-mono tabular-nums">
                    {status.resets} · last by {status.labels?.reset ?? (status.lastReset === "iwdg" ? "IWDG" : status.lastReset === "wwdg" ? "WWDG" : status.lastReset === "standby" ? "Standby exit" : "software")}
                  </dd>
                </>
              )}
              {status.backupKept && (
                <>
                  <dt className="text-muted-foreground">Backup domain</dt>
                  <dd className="text-right">kept on VBAT through the last power cut</dd>
                </>
              )}
              {status.halted && (
                <>
                  <dt className="text-muted-foreground">Reason</dt>
                  <dd className="text-right font-mono break-all text-destructive">{status.halted}</dd>
                </>
              )}
            </dl>
          )}
          {!status && <div className="text-muted-foreground">Runs when the simulation starts. Pins driven by the program replace the manual drives.</div>}
        </div>
      ) : null}
      {data && status && status.clock.problems.length > 0 ? (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>{status.clock.waiting ? "No clock" : "Clock warning"}</AlertTitle>
          <AlertDescription>
            {status.clock.problems.join("; ")}.{" "}
            {!status.clock.waiting
              ? "The program runs here, but a real chip may not run it."
              : status.labels?.noClock
                ? `The core does not run: ${status.labels.noClock}.`
                : "The program is waiting for an oscillator that cannot start — wire a crystal across OSC_IN/OSC_OUT (an oscillator module into OSC_IN for bypass mode), or it times out into its error handler."}
          </AlertDescription>
        </Alert>
      ) : null}
      {status?.analogSupply ? (
        <Alert variant="destructive" data-slot="analog-supply-alert">
          <TriangleAlertIcon />
          <AlertTitle>No analog supply</AlertTitle>
          <AlertDescription>
            {status.analogSupply}. It feeds the reset circuit, the internal oscillators, the PLL and the ADC, so the chip stays in reset. Connect VDDA to VDD.
          </AlertDescription>
        </Alert>
      ) : null}
      {status?.reference ? (
        <Alert data-slot="reference-alert">
          <TriangleAlertIcon />
          <AlertTitle>ADC/DAC reference</AlertTitle>
          <AlertDescription>
            {status.reference}. The ADC and DAC measure against VREF+: an ADC reads full scale for any input above it, and its codes mean nothing outside 1.7 V
            to VDDA. Tie VREF+ to VDDA (on a board, its jumper) or wire a reference to the VREF+ pin.
          </AlertDescription>
        </Alert>
      ) : null}
      {data && status && status.unmodelled.length > 0 ? (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>Not modelled</AlertTitle>
          <AlertDescription>
            The program uses {status.unmodelled.map((u) => u.block).join(", ")}, which the emulator does not have yet. A missing block reads as zero and
            drives no pins; a missing mode of a modelled block is ignored. Code waiting on either will time out or spin.
          </AlertDescription>
        </Alert>
      ) : null}
      {!data && <div className="text-xs text-muted-foreground">No program: the MCU pins float. Load an {rpChipById(chip) ? ".elf, .uf2, .hex or .bin built for the RP2350, for its Arm or its RISC-V cores" : `.elf, .hex or .bin built for the ${chip}`}.</div>}
    </Section>
  )
}

/** Whether `el` has content scrolled out of sight below it, on scroll, on resize, on new content; and how far down it reaches. */
function useMoreBelow(el: HTMLElement | null, onReach?: (bottom: number) => void): boolean {
  const [more, setMore] = React.useState(false)
  const reach = React.useRef(onReach)
  React.useEffect(() => {
    reach.current = onReach
  })
  React.useEffect(() => {
    if (!el) return
    const check = () => {
      setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 2)
      reach.current?.(el.offsetTop + el.offsetHeight)
    }
    check()
    el.addEventListener("scroll", check, { passive: true })
    const resize = new ResizeObserver(check)
    resize.observe(el)
    const content = new MutationObserver(check)
    content.observe(el, { childList: true, subtree: true })
    return () => {
      el.removeEventListener("scroll", check)
      resize.disconnect()
      content.disconnect()
      reach.current?.(0)
    }
  }, [el])
  return more
}
