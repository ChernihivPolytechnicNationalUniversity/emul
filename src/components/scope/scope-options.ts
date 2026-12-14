import { DEFAULT_BEAM, type BeamSettings } from "./phosphor"
import type { ScopeChannel } from "./Scope"

export type ChannelOptions = {
  hidden: boolean
  colour: string | null
  /** null follows the automatic vertical scale. */
  volts: number | null
  /** Offset from the centre in divisions, positive upwards or to the right. */
  offset: number
  intensity: number
}

export type TriggerOptions = {
  source: string | null
  falling: boolean
  level: number | null
  pre: number
}

export type ScopeOptions = {
  beam: BeamSettings
  inputs: Record<string, ChannelOptions>
  trigger: TriggerOptions
  axes: readonly (string | null)[]
  split: boolean
}

export const DEFAULT_CHANNEL: ChannelOptions = { hidden: false, colour: null, volts: null, offset: 0, intensity: 1 }
export const DEFAULT_SCOPE: ScopeOptions = {
  beam: DEFAULT_BEAM,
  inputs: {},
  axes: [null, null],
  split: false,
  trigger: { source: null, falling: false, level: null, pre: 0.1 },
}

export function axisPair(channels: ScopeChannel[], axes: ScopeOptions["axes"]) {
  const x = channels.find((c) => c.id === axes[0])
  const y = channels.find((c) => c.id === axes[1] && c !== x)
  const horizontal = x ?? channels.find((c) => c !== y) ?? channels[0]
  const vertical = y !== horizontal ? y : undefined
  return [horizontal, vertical ?? channels.find((c) => c !== horizontal)].filter((c): c is ScopeChannel => !!c)
}

export function configuredChannels(channels: ScopeChannel[], options: ScopeOptions) {
  return channels.map((c) => {
    const display = options.inputs[c.id] ?? DEFAULT_CHANNEL
    return { ...c, display, color: display.colour ?? c.color }
  })
}

export function preTrigger(n: number, trigger = DEFAULT_SCOPE.trigger) {
  return Math.min(n - 1, Math.floor(n * trigger.pre))
}
