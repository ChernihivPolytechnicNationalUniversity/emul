import { srgbEncode } from "../lib/srgb.ts"
import { LED_RATED_AMPS, ledLight } from "../sim/led-light.ts"
import { smdLedColors, type SmdLedColor } from "./smd-led.ts"

export type LedChannel = { color: SmdLedColor; on: boolean; current: number; vf: number }
export type ChannelLight = { color: SmdLedColor; level: number; mcd?: number }
export const maxChannelCurrent = LED_RATED_AMPS * 1000
export const comChannels = {
  a: { color: "red", on: true, current: 5, vf: 1.9 },
  b: { color: "green", on: false, current: 5, vf: 2.1 },
} as const

export function channelLight({ color, on, current, vf }: LedChannel, manualPercent?: number): ChannelLight {
  if (manualPercent !== undefined) {
    return { color, level: on && Number.isFinite(manualPercent) ? Math.min(100, Math.max(0, manualPercent)) / 100 : 0 }
  }
  const ma = on && Number.isFinite(current) && Number.isFinite(vf) && vf > 0 ? Math.max(0, Math.min(current, maxChannelCurrent)) : 0
  const { level, mcd } = ledLight(ma / 1000, vf)
  return { color, level, mcd }
}

function linear(hex: string, offset: number) {
  const encoded = parseInt(hex.slice(offset, offset + 2), 16) / 255
  return encoded <= .04045 ? encoded / 12.92 : ((encoded + .055) / 1.055) ** 2.4
}

function blend(first: string, second: string, share: number) {
  if (share === 0 || first === second) return first
  if (share === 1) return second
  return "#" + [1, 3, 5].map(offset => {
    const light = linear(first, offset) * (1 - share) + linear(second, offset) * share
    return Math.round(255 * srgbEncode(light)).toString(16).padStart(2, "0")
  }).join("")
}

export function bicolourLight(a: ChannelLight, b: ChannelLight) {
  const [first, second] = a.color < b.color ? [a, b] : [b, a]
  const x = first.level ** 2, y = second.level ** 2
  const share = x + y === 0 ? .5 : y / (x + y)
  const from = smdLedColors[first.color], to = smdLedColors[second.color]
  const color = first.color === "green" && second.color === "red"
    ? blend(share < .5 ? from : to, smdLedColors.orange, 2 * Math.min(share, 1 - share))
    : blend(from, to, share)
  return { color, level: Math.min(1, Math.hypot(a.level, b.level)) }
}
