import * as React from "react"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import type { AcInput, SweepOption } from "@/sim/sweeps"
import { BAND_LIMITS, chosenInput, inputKey } from "./ac-settings"
import { amountText, parseAmount } from "./amount"
import { endText, parseEnd } from "./end-time"
import type { AcStore, SweepStore, TransientStore } from "./graph-store"
import { chosenOption, optionGroups, optionKey, optionLimits, optionName, optionUnit, type SweepRange } from "./sweep-settings"
import { celsiusText, COLDEST, HOTTEST, parseCelsius } from "./temperature"

type AmountFieldProps = {
  value: number
  read: (text: string, shown: number) => number | null
  write: (value: number) => string
  onSet: (value: number) => void
  /** Enter runs with what was typed. */
  onRun: () => void
  label: string
  title: string
  /** What holds cannot be run with. */
  wrong?: boolean
  className?: string
}

/** A value typed with its unit. It holds from the moment it reads as one. */
function AmountField({ value, read, write, onSet, onRun, label, title, wrong, className }: AmountFieldProps) {
  /** What is being typed and the value it is typed over; null: nothing is, the field shows what holds. */
  const [typing, setTyping] = React.useState<{ text: string; over: number } | null>(null)
  const typed = typing ? read(typing.text, typing.over) : value
  return (
    <Input
      value={typing?.text ?? write(value)}
      className={cn("h-6 rounded-md px-1.5 py-0 text-[0.6875rem] text-foreground tabular-nums md:text-[0.6875rem]", className)}
      aria-label={label}
      aria-invalid={typed === null || (wrong && !typing)}
      title={title}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        const [text, over] = [e.currentTarget.value, typing?.over ?? value]
        setTyping({ text, over })
        const next = read(text, over)
        if (next !== null && next !== value) onSet(next)
      }}
      onBlur={() => setTyping(null)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && typing) {
          e.stopPropagation()
          if (typing.over !== value) onSet(typing.over)
          setTyping(null)
        }
        if (e.key !== "Enter" || typed === null) return
        setTyping(null)
        onRun()
      }}
    />
  )
}

/** How far the next run goes. */
export function EndField({ store, onRun }: { store: TransientStore; onRun: () => void }) {
  return (
    <label className="flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
      to
      <AmountField value={store.until} read={parseEnd} write={endText} onSet={(s) => store.setUntil(s)} onRun={onRun} label="End time" title="Simulated time from power-on to the end: 500 µs, 10 ms, 2 s" className="w-20" />
    </label>
  )
}

/** How warm the circuit is in the next run of any analysis. */
export function TemperatureField({ celsius, onCelsius, onRun }: { celsius: number; onCelsius: (celsius: number) => void; onRun: () => void }) {
  return (
    <label className="flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
      at
      <AmountField value={celsius} read={parseCelsius} write={celsiusText} onSet={onCelsius} onRun={onRun} label="Temperature" title={`Temperature of the diodes and transistors, from ${COLDEST} to ${HOTTEST} °C. Other parts do not drift.`} className="w-14" />
    </label>
  )
}

/** `kind`: what it is, where its name does not say it. */
type Choice = { key: string; name: string; kind?: string }

type RangeFieldsProps = {
  /** What there is to take through a range, and which of it is. */
  groups: readonly { label?: string; choices: readonly Choice[] }[]
  chosen: string
  onChoose: (key: string) => void
  label: string
  range: SweepRange
  limits: SweepRange
  unit: string
  onRange: (range: SweepRange) => void
  onRun: () => void
  /** What the two fields are called and what they say of themselves. */
  from: { label: string; title: string }
  to: { label: string; title: string }
  className?: string
}

/** What the next run takes through which range. */
function RangeFields({ groups, chosen, onChoose, label, range, limits, unit, onRange, onRun, className, ...names }: RangeFieldsProps) {
  const items = groups.flatMap((g) => g.choices.map(({ key, name }) => ({ value: key, label: name })))
  const field = (end: "from" | "to") => (
    <AmountField
      key={`${chosen} ${end}`}
      value={range[end]}
      read={(text, shown) => {
        const value = parseAmount(text, unit, shown)
        return value !== null && value >= limits.from && value <= limits.to ? value : null
      }}
      write={(value) => amountText(value, unit)}
      onSet={(value) => onRange({ ...range, [end]: value })}
      onRun={onRun}
      wrong={range.from === range.to}
      {...names[end]}
      className="w-16"
    />
  )
  return (
    <div className="flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
      <Select value={chosen} items={items} onValueChange={(v) => v !== null && onChoose(v)}>
        <SelectTrigger size="sm" className={cn("h-6 max-w-48 text-[0.6875rem] text-foreground", className)} aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start">
          {groups.map((g, i) => (
            <SelectGroup key={i}>
              {g.label && <SelectLabel>{g.label}</SelectLabel>}
              {g.choices.map(({ key, name, kind }) => (
                <SelectItem key={key} value={key} className="text-xs">
                  {name}
                  {kind && <span className="text-muted-foreground">{kind}</span>}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      from
      {field("from")}
      to
      {field("to")}
    </div>
  )
}

/** The setting the next sweep takes through a range. */
export function SweepFields({ store, options, onRun }: { store: SweepStore; options: readonly SweepOption[]; onRun: () => void }) {
  const groups = React.useMemo(() => optionGroups(options).map((g) => ({ label: g.label, choices: g.options.map((o) => ({ key: optionKey(o), name: optionName(o) })) })), [options])
  const option = chosenOption(options, store.chosen)
  if (!option) return <span className="text-[0.6875rem] text-muted-foreground">nothing to sweep</span>
  const key = optionKey(option)
  return (
    <RangeFields
      groups={groups}
      chosen={key}
      onChoose={(k) => store.choose(k)}
      label="Swept setting"
      range={store.rangeOf(option)}
      limits={optionLimits(option)}
      unit={optionUnit(option)}
      onRange={(range) => store.setRange(key, range)}
      onRun={onRun}
      from={{ label: "Sweep from", title: "The value the sweep starts at. From the higher one down, a circuit with hysteresis shows its other branch." }}
      to={{ label: "Sweep to", title: "The value the sweep ends at" }}
      className="min-w-24"
    />
  )
}

/** The source the next AC analysis has for its input, and the frequencies it goes through. */
export function AcFields({ store, inputs, onRun }: { store: AcStore; inputs: readonly AcInput[]; onRun: () => void }) {
  const groups = React.useMemo(() => [{ choices: inputs.map((i) => ({ key: inputKey(i), name: i.name, kind: i.kind })) }], [inputs])
  const input = chosenInput(inputs, store.chosen)
  if (!input) return <span className="text-[0.6875rem] text-muted-foreground">no input</span>
  return (
    <div className="flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
      input
      <RangeFields
        groups={groups}
        chosen={inputKey(input)}
        onChoose={(k) => store.choose(k)}
        label="Input"
        range={store.band}
        limits={BAND_LIMITS}
        unit="Hz"
        onRange={(band) => store.setBand(band)}
        onRun={onRun}
        from={{ label: "From frequency", title: "The lowest frequency: 10 Hz, 0.1 Hz" }}
        to={{ label: "To frequency", title: "The highest frequency: 100 kHz, 1 MHz" }}
      />
    </div>
  )
}
