import { pinKey, type PartState, type PlacedObject } from "@/schematic/types"
import type { ComponentDef } from "@/schematic/types"
import type { NetMap } from "@/schematic/nets"
import { pinText } from "@/components/bus/bus-model"

/**
 * A logic analyser on the bench (a part with `ComponentDef.analyser`), as the PC's Logic tab sees
 * it: while its USB is plugged in, every channel wired to something is one more channel of the
 * capture, named by the part and the line ("LA1 CH3 · U1.D14"), in its lead's colour. A channel
 * left loose is not offered (the clones' 100 kΩ reads it 0 anyway); unplugged, none are: the PC
 * no longer sees the device.
 */
export type AnalyserChannel = { id: string; object: string; pin: string; label: string; color: string; probe: { id: string; a: string; b: null } }

/** The probe id of an analyser's channel: its own, so a watched bus or a held probe on the same net is another channel. */
export const analyserProbeId = (object: string, pin: string) => `la:${object}:${pin}`

type Ctx = {
  objects: readonly PlacedObject[]
  nets: NetMap
  defOf: (o: PlacedObject) => ComponentDef | undefined
  /** A part's state (the USB plug), or its initial one. */
  partState: (object: PlacedObject, part: string) => PartState
}

export function analyserChannels(ctx: Ctx): AnalyserChannel[] {
  const out: AnalyserChannel[] = []
  for (const o of ctx.objects) {
    const def = ctx.defOf(o)
    const a = def?.analyser
    if (!a || !ctx.partState(o, a.usb).on) continue
    const ref = o.props?.ref || def.name
    a.channels.forEach((pin, i) => {
      const key = pinKey(o.id, pin)
      const net = ctx.nets.netOfPin(key)
      const others = net ? ctx.nets.pinsOf(net).filter((k) => k !== key) : []
      if (!others.length) return
      // The line it is on, by the pin there that matters most: a board's, then the first.
      const on = others.find((k) => !!ctx.defOf(ctx.objects.find((x) => x.id === k.slice(0, k.lastIndexOf(":")))!)?.chip) ?? others[0]
      const id = analyserProbeId(o.id, pin)
      out.push({ id, object: o.id, pin, label: `${ref} ${pin} · ${pinText(on, ctx)}`, color: a.colors[i % a.colors.length], probe: { id, a: key, b: null } })
    })
  }
  return out
}
