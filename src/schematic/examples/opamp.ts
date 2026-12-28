import { AudioWaveformIcon, LightbulbIcon } from "lucide-react"
import { example } from "../example"

/**
 * The inverting amplifier: a TL072 on ±12 V, 10 kΩ in, 100 kΩ back, so a 1 kHz sine of 0.5 V
 * peak comes out ten times larger and upside down into a 10 kΩ load. IN+ sits on ground, and
 * the feedback holds IN− there too — the virtual ground the inspector reads within microvolts.
 * Turned up past about 1.1 V peak the output runs into the TL072's swing, a volt and more short
 * of each rail, and clips. `tests/parts/opamp-examples.test.ts` checks the gain and the clipping.
 */
export const opampAmplifier = example({
  id: "opamp-amplifier",
  name: "Op amp inverting amplifier",
  description:
    "A TL072 on ±12 V with 10 kΩ in and 100 kΩ of feedback: a 1 kHz sine of 0.5 V peak comes out ×10 and inverted. Probe G1 and the output with the oscilloscope; raise G1 past 1.1 V peak to see the output clip short of the rails.",
  icon: AudioWaveformIcon,
  circuit(c) {
    const g1 = c.part("ac-source", { at: [0, 9], props: { value: "350 mV", freq: "1 kHz", rint: "50 Ω", imax: "100 mA" } })
    const r1 = c.part("resistor", { at: [5, 7], props: { value: "10 kΩ" } })
    const rf = c.part("resistor", { at: [17, -1], props: { value: "100 kΩ" } })
    const u1 = c.part("opamp-tl072", { at: [18, 6] })
    const rl = c.part("resistor", { at: [24, 10], rotation: 90, props: { value: "10 kΩ" } })
    const vin = c.node(13, 8)
    const out = c.node(25, 9)
    c.wire(g1.pin("+"), r1.pin("1"))
    c.chain(r1.pin("2"), vin, u1.pin("IN-"))
    c.wire(vin, rf.pin("1"))
    c.wire(rf.pin("2"), out)
    c.chain(u1.pin("OUT"), out, rl.pin("1"))
    c.wire(rl.pin("2"), c.ground(25, 15))
    c.wire(u1.pin("IN+"), c.ground(16, 11))
    c.wire(g1.pin("-"), c.ground(1, 14))
    c.wire(c.supply(21, 4, 12), u1.pin("V+"))
    c.wire(c.supply(21, 14, -12), u1.pin("V-"))
  },
})

/**
 * The astable multivibrator: the op amp's output charges C1 through R1 towards whichever rail it
 * sits at, R2 and R3 put half the output on IN+, and each time C1 crosses that the output flips
 * to the other rail. The generic op amp swings rail to rail on ±9 V, so the period is the
 * textbook's 2 R1 C1 ln((1 + β) / (1 − β)) with β = R2 / (R2 + R3) = ½: 2 × 47 kΩ × 10 µF × ln 3,
 * 1.03 s. The output lights LED1 while high and LED2, the other way round, while low.
 */
export const opampFlasher = example({
  id: "opamp-flasher",
  name: "Op amp flasher",
  description:
    "The textbook astable on ±9 V: R1 and C1 time it, R2 and R3 feed half the output back to IN+, so it flips every R1·C1·ln 3 — a period of 1.03 s — and lights LED1 and LED2 in turn. Select U1 to watch it held at a rail by its own positive feedback.",
  icon: LightbulbIcon,
  circuit(c) {
    const u1 = c.part("opamp-generic", { at: [18, 6] })
    const r1 = c.part("resistor", { at: [17, -1], props: { value: "47 kΩ" } })
    const c1 = c.part("capacitor", { at: [12, 9], rotation: 90, props: { value: "10 µF", vmax: "25 V" } })
    const r2 = c.part("resistor", { at: [15, 19], rotation: 90, props: { value: "100 kΩ" } })
    const r3 = c.part("resistor", { at: [21, 17], props: { value: "100 kΩ" } })
    const r4 = c.part("resistor", { at: [27, 8], props: { value: "1 kΩ" } })
    const led1 = c.part("led", { at: [32, 10], rotation: 90, props: { value: "red", imax: "20 mA" }, labels: { ref: [32.35, 12.1, "end"], value: [32.35, 12.6, "end"] } })
    const led2 = c.part("led", { at: [35, 10], rotation: 270, props: { value: "green", imax: "20 mA" } })
    const minus = c.node(13, 8)
    const plus = c.node(16, 10)
    const divider = c.node(16, 18)
    const out = c.node(25, 9)
    const leds = c.node(33, 9)
    c.chain(u1.pin("IN-"), minus, r1.pin("1"))
    c.wire(minus, c1.pin("1"))
    c.wire(c1.pin("2"), c.ground(13, 14))
    c.wire(r1.pin("2"), out)
    c.chain(u1.pin("OUT"), out, r4.pin("1"))
    c.chain(r4.pin("2"), leds, led1.pin("A"))
    c.wire(leds, led2.pin("K"))
    c.wire(led1.pin("K"), c.ground(33, 15))
    c.wire(led2.pin("A"), c.ground(36, 15))
    c.chain(u1.pin("IN+"), plus, divider, r3.pin("1"))
    c.wire(r3.pin("2"), out)
    c.wire(divider, r2.pin("1"))
    c.wire(r2.pin("2"), c.ground(16, 24))
    c.wire(c.supply(21, 4, 9), u1.pin("V+"))
    c.wire(c.supply(21, 14, -9), u1.pin("V-"))
  },
})

export const opampExamples = [opampAmplifier, opampFlasher]
