import { CpuIcon, Volume2Icon } from "lucide-react"
import { module, port } from "./code/circuit"
import { example } from "./example"
import { nucleoApp } from "./projects"

const MAGNETIC = "buzzer-cem-1203-42"
const DRIVER = { value: "2N2222", beta: "150", rc: "0.5 Ω", icmax: "600 mA", vcemax: "40 V", pmax: "500 mW" }

export const buzzersOnDc = example({
  id: "buzzers-on-dc",
  name: "Buzzers on DC: active beeps, passive clicks",
  description:
    "Hold SW1: the active TMB12A05 beeps its own 2.4 kHz for as long as it has DC, while the passive CEM-1203(42) only clicks when the button closes and again when it opens — a passive buzzer needs a changing current. Select either buzzer to read what it is doing.",
  icon: Volume2Icon,
  circuit(c) {
    const bat = c.part("battery", { at: [0, 4], props: { chem: "alkaline", cells: "3", capacity: "2.5 Ah" } })
    const sw = c.part("pushbutton", { ref: "SW1", at: [4, 0], props: { value: "push switch", imax: "1 A" } })
    const active = c.part("buzzer-tmb12a05", { ref: "BZ1", at: [13, 4], rotation: 90 })
    const limit = c.part("resistor", { at: [24, 2], rotation: 90, props: { value: "47 Ω", power: "0.25" } })
    const passive = c.part(MAGNETIC, { ref: "BZ2", at: [25, 7], rotation: 90 })
    const split = c.node(13, 1)
    const right = c.node(25, 1)
    c.wire(bat.pin("+"), sw.pin("1"))
    c.chain(sw.pin("2"), split, right)
    c.wire(split, active.pin("1"))
    c.wire(active.pin("2"), c.ground(13, 11))
    c.wire(right, limit.pin("1"))
    c.wire(limit.pin("2"), passive.pin("1"))
    c.wire(passive.pin("2"), c.ground(25, 14))
    c.wire(bat.pin("-"), c.ground(1, 11))
  },
})

const toneStage = module({
  name: "stage",
  settings: {},
  ports: { supply: port.power, drive: port.signal },
  build(c) {
    const base = c.part("resistor", { at: [0, 4], props: { value: "1 kΩ", power: "0.25" } })
    const q = c.part("npn", { at: [6, 3], props: DRIVER })
    const limit = c.part("resistor", { at: [9, -10], rotation: 90, props: { value: "22 Ω", power: "0.25" } })
    const buzzer = c.part(MAGNETIC, { ref: "buzzer", at: [10, -5], rotation: 90 })
    const flyback = c.part("diode", { at: [16, -4], rotation: 270, props: { value: "1N4148" } })
    const coilTop = c.node(10, -5)
    const coilBottom = c.node(10, 2)
    const clampTop = c.node(17, -5)
    const clampBottom = c.node(17, 2)
    c.wire(base.pin("2"), q.pin("B"))
    c.chain(limit.pin("2"), coilTop, buzzer.pin("1"))
    c.chain(buzzer.pin("2"), coilBottom, q.pin("C"))
    c.chain(coilTop, clampTop, flyback.pin("K"))
    c.chain(flyback.pin("A"), clampBottom, coilBottom)
    c.wire(q.pin("E"), c.ground(9, 10))
    return { supply: limit.pin("1"), drive: base.pin("1") }
  },
})

export const toneGenerator = example({
  id: "buzzer-tone-generator",
  name: "Buzzer: 555 tone generator, sweep the resonance",
  description:
    "An NE555 astable from 630 Hz to 4.8 kHz (VR1) switching a passive CEM-1203(42) through a 2N2222 with a 1N4148 across the coil; 22 Ω holds the coil at its rated 3.3 V. Turn VR1 and watch BZ1's level: it peaks near 0.8, where the tone sits on the buzzer's 2.08 kHz resonance, and at low settings the loudest part of the sound is a harmonic of the drive landing on it.",
  icon: Volume2Icon,
  circuit(c) {
    const src = c.part("dc-source", { at: [0, 10], props: { value: "5 V", rint: "0.1 Ω" } })
    const u = c.part("ne555", { ref: "U1", at: [18, 9] })
    const ra = c.part("resistor", { at: [9, 3], rotation: 90, props: { value: "1 kΩ" } })
    const rb = c.part("resistor", { at: [9, 9], rotation: 90, props: { value: "1 kΩ" } })
    const vr = c.part("potentiometer", { ref: "VR1", at: [9, 15], rotation: 90, props: { value: "10 kΩ", pos: "0.5" } })
    const timer = c.part("capacitor", { at: [9, 21], rotation: 90, props: { value: "100 nF" } })
    const cc = c.part("capacitor", { at: [24, 21], rotation: 90, props: { value: "10 nF" } })
    const top = [1, 10, 22, 25, 40].map((x) => c.node(x, 0))
    const dis = c.node(10, 8)
    const wiper = c.node(10, 14)
    const timing = c.node(10, 20)
    const trig = c.node(17, 16)
    c.chain(...top)
    c.wire(src.pin("+"), top[0])
    c.wire(src.pin("-"), c.ground(1, 17))
    c.wire(top[1], ra.pin("1"))
    c.chain(ra.pin("2"), dis, rb.pin("1"))
    c.wire(dis, u.pin("DIS"))
    c.chain(rb.pin("2"), wiper, vr.pin("1"))
    c.wire(vr.pin("W"), wiper, [[12, 14]])
    c.chain(vr.pin("2"), timing, timer.pin("1"))
    c.wire(timer.pin("2"), c.ground(10, 28))
    c.wire(timing, trig)
    c.wire(u.pin("THRES"), trig)
    c.wire(trig, u.pin("TRIG"))
    c.wire(top[2], u.pin("RESET"))
    c.wire(top[3], u.pin("VCC"))
    c.wire(u.pin("GND"), c.ground(22, 20))
    c.wire(u.pin("CTRL"), cc.pin("1"))
    c.wire(cc.pin("2"), c.ground(25, 28))
    const stage = c.use(toneStage, { at: [30, 13] })
    c.wire(u.pin("OUT"), stage.drive)
    c.wire(top[4], stage.supply)
  },
})

const oscillator = module({
  name: "oscillator",
  settings: { charge: "1 kΩ", discharge: "4.7 kΩ", timing: "100 nF", electrolytic: false },
  ports: { charge: port.power, reset: port.power, supply: port.power, control: port.signal, out: port.signal },
  build(c, { charge, discharge, timing, electrolytic }) {
    const u = c.part("ne555", { at: [9, 9] })
    const cap = electrolytic
      ? c.part("capacitor-polarized", { at: [0, 19], rotation: 90, props: { value: timing, vmax: "16 V" } })
      : c.part("capacitor", { at: [0, 19], rotation: 90, props: { value: timing } })
    const ra = c.part("resistor", { at: [0, 3], rotation: 90, props: { value: charge } })
    const rb = c.part("resistor", { at: [0, 11], rotation: 90, props: { value: discharge } })
    const dis = c.node(1, 8)
    const ramp = c.node(1, 18)
    const trig = c.node(8, 16)
    c.chain(ra.pin("2"), dis, rb.pin("1"))
    c.wire(dis, u.pin("DIS"))
    c.chain(rb.pin("2"), ramp, cap.pin("1"))
    c.wire(cap.pin("2"), c.ground(1, 26))
    c.wire(ramp, trig)
    c.wire(u.pin("THRES"), trig)
    c.wire(trig, u.pin("TRIG"))
    c.wire(u.pin("GND"), c.ground(13, 20))
    return { charge: ra.pin("1"), reset: u.pin("RESET"), supply: u.pin("VCC"), control: u.pin("CTRL"), out: u.pin("OUT") }
  },
})

export const twoToneSiren = example({
  id: "buzzer-siren",
  name: "Buzzer: two-tone siren from two 555s",
  description:
    "U1 runs at about 1 Hz and pulls U2's CONT pin down through 4.7 kΩ every other half second: U2's thresholds drop and its tone jumps from 1.4 kHz to 2.1 kHz, right onto the CEM-1203(42)'s resonance, so the high note is also the loud one. Select BZ1 to watch the tone and level alternate.",
  icon: Volume2Icon,
  circuit(c) {
    const src = c.part("dc-source", { at: [0, 10], props: { value: "5 V", rint: "0.1 Ω" } })
    const top = [1, 10, 22, 25, 34, 46, 49, 64].map((x) => c.node(x, 0))
    c.chain(...top)
    c.wire(src.pin("+"), top[0])
    c.wire(src.pin("-"), c.ground(1, 17))
    const slow = c.use(oscillator, { ref: "slow", at: [9, 0], settings: { charge: "10 kΩ", discharge: "68 kΩ", timing: "10 µF", electrolytic: true } })
    c.wire(top[1], slow.charge)
    c.wire(top[2], slow.reset)
    c.wire(top[3], slow.supply)
    const smoothing = c.part("capacitor", { ref: "C2", at: [24, 21], rotation: 90, props: { value: "10 nF" } })
    c.wire(slow.control, smoothing.pin("1"))
    c.wire(smoothing.pin("2"), c.ground(25, 28))
    const tone = c.use(oscillator, { ref: "tone", at: [33, 0] })
    c.wire(top[4], tone.charge)
    c.wire(top[5], tone.reset)
    c.wire(top[6], tone.supply)
    const mod = c.part("resistor", { ref: "R5", at: [30, 30], props: { value: "4.7 kΩ" } })
    const out1 = c.node(29, 14)
    c.wire(slow.out, out1)
    c.wire(out1, mod.pin("1"), [[29, 31]])
    c.wire(mod.pin("2"), tone.control, [[49, 31]])
    const stage = c.use(toneStage, { at: [54, 13] })
    c.wire(tone.out, stage.drive)
    c.wire(top[7], stage.supply)
  },
})

export const nucleoMelody = example({
  id: "nucleo-melody",
  name: "Nucleo melody on a piezo",
  description:
    "STM32 firmware playing tunes the way Arduino's tone() does: TIM2 makes a 50 % square on D13 at each note's frequency (ARR = 1 MHz / f) and silences it between notes. A piezo needs no transistor, so it hangs straight on the pin. Arduino's toneMelody jingle, then Ode to Joy, over and over; select BZ1 to read each note.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: nucleoApp("melody") }],
  circuit(c) {
    const u = c.part("nucleo-f429zi", { at: [0, 0] })
    const bz = c.part("buzzer-pkm13epyh4000-a0", { ref: "BZ1", at: [38, 14], rotation: 90, mirror: true })
    c.wire(u.pin("CN7-10"), bz.pin("1"))
    c.wire(u.pin("CN7-8"), bz.pin("2"))
  },
})

export const buzzerExamples = [buzzersOnDc, toneGenerator, twoToneSiren, nucleoMelody]
