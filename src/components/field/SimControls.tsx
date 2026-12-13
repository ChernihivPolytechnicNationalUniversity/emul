import { ActivityIcon, BinaryIcon, GaugeIcon, PauseIcon, PlayIcon, RotateCcwIcon, TriangleAlertIcon, Volume2Icon, VolumeXIcon } from "lucide-react"
import { KEYMAP, labelFor } from "@/lib/keymap"
import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ButtonGroup, ButtonGroupSeparator } from "@/components/ui/button-group"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Slider } from "@/components/ui/slider"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { SimReadout } from "@/sim/use-simulation"
import { SPEEDS, formatSpeed as format } from "@/sim/speeds"
import { benchAudio, useSoundSettings } from "@/sim/audio"
import { PRECISIONS, type TimingMode } from "@/sim/timing"
import { benchTiming, useTimingSettings } from "@/sim/timing-settings"

/** Slider range; wider than the presets and logarithmic, so every decade gets the same travel. */
const MIN_SPEED = 0.01
const MAX_SPEED = 4
/** Slider steps per decade: ~1.5% per step near 1×. */
const STEPS_PER_DECADE = 160
/** Below this share of the requested speed the gauge shows what the solver actually manages. */
const LAGGING = 0.9

const toSlider = (speed: number) => Math.round(Math.log10(speed / MIN_SPEED) * STEPS_PER_DECADE)
const fromSlider = (pos: number) => MIN_SPEED * 10 ** (pos / STEPS_PER_DECADE)
const SLIDER_MAX = toSlider(MAX_SPEED)

/** Snap to a preset when the slider lands within half a step of it, so 1× stays reachable. */
function snap(speed: number) {
  const preset = SPEEDS.find((s) => Math.abs(Math.log10(s.value / speed)) < 0.5 / STEPS_PER_DECADE)
  return preset ? preset.value : Number(speed.toPrecision(2))
}

type SimControlsProps = React.ComponentProps<"div"> & {
  sim: SimReadout
  speed: number
  /** False before the first step: there is nothing to start over from. */
  started: boolean
  scopeOpen: boolean
  logicOpen: boolean
  onScopeToggle: () => void
  onLogicToggle: () => void
  onToggle: () => void
  onRestart: () => void
  onSpeedChange: (speed: number) => void
}

export function SimControls({ sim, speed, started, scopeOpen, logicOpen, onScopeToggle, onLogicToggle, onToggle, onRestart, onSpeedChange, className, ...props }: SimControlsProps) {
  // A heavy circuit (an MCU rendering a display) can't keep up with the setting: the gauge then
  // reads the achieved speed, not the wish, and says so.
  const lagging = sim.running && sim.rate !== null && sim.rate < speed * LAGGING
  return (
    <div data-slot="sim-controls" className={cn("flex items-center gap-2 max-md:flex-col-reverse max-md:items-start max-md:gap-1", className)} {...props}>
      <ButtonGroup>
        <Tooltip>
          <TooltipTrigger render={<Button variant={sim.running ? "secondary" : "default"} size="sm" onClick={onToggle} />}>
            {sim.running ? <PauseIcon /> : <PlayIcon />}
            <span className="max-md:sr-only">{sim.running ? "Pause" : "Run"}</span>
          </TooltipTrigger>
          <TooltipContent>{sim.running ? "Pause simulation" : "Run electrical simulation"}</TooltipContent>
        </Tooltip>
        <ButtonGroupSeparator />
        <Tooltip>
          <TooltipTrigger render={<Button variant="outline" size="icon-sm" disabled={!started} onClick={onRestart} />}>
            <RotateCcwIcon />
          </TooltipTrigger>
          <TooltipContent>{started ? "Start over from 0 s" : "Nothing to start over yet"}</TooltipContent>
        </Tooltip>
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger
              render={
                <DropdownMenuTrigger render={<Button variant="outline" size="sm" className={cn("tabular-nums", lagging && "text-amber-600 dark:text-amber-400")} />}>
                  <GaugeIcon />
                  {format(lagging ? sim.rate! : speed)}
                </DropdownMenuTrigger>
              }
            />
            <TooltipContent>
              {lagging ? `Running at ${format(sim.rate!)}: the circuit is too heavy for the ${format(speed)} setting` : "Simulation speed"}
            </TooltipContent>
          </Tooltip>
          <DropdownMenuContent side="top" align="start" className="w-56">
            <div className="flex items-center gap-2 px-1.5 py-1.5">
              <span className="w-12 shrink-0 text-xs tabular-nums text-muted-foreground">{format(speed)}</span>
              <Slider
                aria-label="Simulation speed"
                min={0}
                max={SLIDER_MAX}
                step={1}
                value={toSlider(speed)}
                onValueChange={(v) => onSpeedChange(snap(fromSlider(Array.isArray(v) ? v[0] : v)))}
              />
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup value={String(speed)} onValueChange={(v) => onSpeedChange(Number(v))}>
              {SPEEDS.map((s) => (
                <DropdownMenuRadioItem key={s.value} value={String(s.value)}>
                  <span className="w-12 shrink-0 tabular-nums text-muted-foreground">{format(s.value)}</span>
                  {s.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <TimingControl />
          </DropdownMenuContent>
        </DropdownMenu>
        {benchAudio.available && <SoundControl />}
        <ButtonGroupSeparator />
        <Instrument action="scope" name="Oscilloscope" keys={labelFor(KEYMAP.scope)} open={scopeOpen} onToggle={onScopeToggle} Icon={ActivityIcon} />
        <Instrument action="logic" name="Logic analyser" keys={labelFor(KEYMAP.logic)} open={logicOpen} onToggle={onLogicToggle} Icon={BinaryIcon} />
      </ButtonGroup>
      {sim.live && (
        <Badge variant="secondary" className="tabular-nums">
          {sim.time.toFixed(3)} s
        </Badge>
      )}
      {sim.live && !sim.converged && (
        <Tooltip>
          <TooltipTrigger render={<Badge variant="destructive" />}>
            <TriangleAlertIcon />
            no convergence
          </TooltipTrigger>
          <TooltipContent>The solver did not settle this step; readings may be off.</TooltipContent>
        </Tooltip>
      )}
    </div>
  )
}

type InstrumentProps = { action: string; name: string; keys: string; open: boolean; onToggle: () => void; Icon: React.ComponentType<{ className?: string }> }

function Instrument({ action, name, keys, open, onToggle, Icon }: InstrumentProps) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant={open ? "default" : "outline"} size="sm" data-action={action} aria-pressed={open} aria-label={name} aria-keyshortcuts={keys} onClick={onToggle} />}>
        <Icon />
        <kbd className={cn("inline-flex h-4 min-w-4 items-center justify-center rounded-[4px] px-0.5 font-mono text-[10px] leading-none pointer-coarse:hidden", open ? "border border-b-2 border-primary-foreground/40" : "border border-b-2 bg-background text-foreground/70")}>{keys}</kbd>
      </TooltipTrigger>
      <TooltipContent>
        {name} — {keys}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * Fixed 20 µs steps, or adaptive ones: every pin change and pulse edge at its own time, the steps
 * between sized to the precision (src/sim/timing.ts). Draft runs fastest; finer costs steps where
 * the circuit moves.
 */
function TimingControl() {
  const timing = useTimingSettings()
  const precision = PRECISIONS[timing.precision] ?? PRECISIONS[0]
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>Timing</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={timing.mode} onValueChange={(mode) => benchTiming.set({ mode: mode as TimingMode })}>
          <DropdownMenuRadioItem value="fixed">
            Fixed step
            <span className="ml-auto text-xs tabular-nums text-muted-foreground">20 µs</span>
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="adaptive">
            Adaptive
            <span className="ml-auto text-xs text-muted-foreground">exact edges</span>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
      {timing.mode === "adaptive" && (
        <div className="flex flex-col gap-1.5 px-1.5 pt-1 pb-1.5">
          <div className="flex items-center gap-2">
            <span className="w-16 shrink-0 text-xs text-muted-foreground">{precision.label}</span>
            <Slider
              aria-label="Wanted precision"
              min={0}
              max={PRECISIONS.length - 1}
              step={1}
              value={timing.precision}
              onValueChange={(v) => benchTiming.set({ precision: Array.isArray(v) ? v[0] : v })}
            />
          </div>
          <span className="text-xs text-muted-foreground">{precision.hint}</span>
        </div>
      )}
    </>
  )
}

function SoundControl() {
  const sound = useSoundSettings()
  const silent = sound.muted || sound.volume === 0
  const percent = Math.round(sound.volume * 100)
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger render={<Button variant="outline" size="icon-sm" aria-label={silent ? "Sound: muted" : `Sound: ${percent}%`} />}>
              {silent ? <VolumeXIcon /> : <Volume2Icon />}
            </DropdownMenuTrigger>
          }
        />
        <TooltipContent>{silent ? "Buzzers are muted" : "Buzzers' sound"}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="top" align="start" className="w-48">
        <div className="flex items-center gap-2 px-1.5 py-1.5">
          <span className="w-10 shrink-0 text-xs tabular-nums text-muted-foreground">{percent}%</span>
          <Slider aria-label="Volume" min={0} max={100} step={1} value={percent} onValueChange={(v) => benchAudio.set({ volume: (Array.isArray(v) ? v[0] : v) / 100, muted: false })} />
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={sound.muted} onCheckedChange={(muted) => benchAudio.set({ muted })}>
          Mute
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
