import { CpuIcon } from "lucide-react"
import { module, port } from "../code/circuit"
import { example } from "../example"
import { nucleoApp } from "../projects"

/** A BC547 pulling a common down: collector to the display below, emitter up to its own ground, 1 kΩ into the base. */
const digitDriver = module({
  name: "digit",
  settings: {},
  ports: { base: port.signal, common: port.signal },
  build(c) {
    const q = c.part("npn", { at: [-3, 23], rotation: 180, mirror: true, props: { value: "BC547" } })
    const r = c.part("resistor", { at: [-5, 20], rotation: 90, props: { value: "1 kΩ", power: "0.25" } })
    c.wire(r.pin("2"), q.pin("B"))
    c.wire(q.pin("E"), c.ground(3, 24), [[3, 22]])
    return { base: r.pin("1"), common: q.pin("C") }
  },
})

/**
 * A four-digit common-cathode display multiplexed: firmware/hal/Src/sevenseg.c counts the
 * seconds since reset on a CC56-12EWA, TIM6 at 1 kHz lighting one digit per millisecond
 * (250 Hz refresh), the decimal point of digit 2 as a separator.
 *
 * Segments a–g, DP come from eight GPIOs on CN10 (D6 D5 D4 D3 D2 D1 D0 D42) through 220 Ω
 * each: (3.3 − 1.8 − ~0.2 V) / 220 Ω ≈ 6 mA a segment. A digit with all eight lit sinks
 * ~48 mA through its common, twice the F429's 25 mA absolute maximum for one pin, so each
 * common goes to ground through a BC547 whose base takes a GPIO on CN7 (D12 D13 D14 D15)
 * through 1 kΩ: 2.6 mA of base current saturates it at 48 mA (Ic max 100 mA). At 1/4 duty a
 * segment averages ~1.5 mA against its 30 mA DC and 160 mA peak ratings.
 */
export const nucleoSevenSeg = example({
  id: "nucleo-7seg",
  name: "Nucleo 4-digit 7-segment",
  description: "A CC56-12EWA multiplexed by TIM6 at 1 kHz: segments through 220 Ω from eight GPIOs, each digit's cathode pulled down by a BC547; counts seconds 00.00–99.99.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: nucleoApp("sevenseg") }],
  circuit(c) {
    const u = c.part("nucleo-f429zi", { at: [0, 0] })

    // Segments: each wire runs right to its own column, down through a vertical 220 Ω and on to
    // the display's pin on rows 40..47; the top row takes the rightmost column so no two wires cross.
    const ds = c.part("seven-segment-4-cc", { at: [52, 39], props: { value: "CC56-12EWA" } })
    const segments = [["a", "D6"], ["b", "D5"], ["c", "D4"], ["d", "D3"], ["e", "D2"], ["f", "D1"], ["g", "D0"], ["DP", "D42"]] as const
    segments.forEach(([segment, pin], i) => {
      const x = 49 - 2 * i
      const r = c.part("resistor", { at: [x - 1, 34], rotation: 90, props: { value: "220 Ω", power: "0.25" }, labels: { ref: [x + 0.3, 34.5, "start"], value: [x + 0.3, 37.5, "start"] } })
      c.wire(u.pin(pin), r.pin("1"), [{ x }])
      c.wire(r.pin("2"), ds.pin(segment), [{ y: 40 + i }])
    })

    // The rightmost driver takes the highest header row, so the base wires nest; D1 runs
    // straight up, D2..D4 fan right.
    const digits = [["D1", "D12"], ["D2", "D13"], ["D3", "D14"], ["D4", "D15"]] as const
    digits.forEach(([digit, pin], k) => {
      const x = 56 + 11 * k
      const { base, common } = c.use(digitDriver, { at: [x, 0] })
      c.wire(u.pin(pin), base, [{ x: x - 4 }])
      c.wire(ds.pin(digit), common, k === 0 ? [] : [{ y: 28 + k }, { x }])
    })
  },
})
