export type BlElectrical = {
  vdd: number
  vddMin: number
  vddMax: number
  por: number
  inputThresholdsOfVdd: { rising: number; falling: number }
  pinCurrentMax: number
  pinVoltageMax: number
  tolerantPins: readonly number[]
  tolerantVoltageMax: number
  outputOhms: number
  pullUpOhms: number
  pullDownOhms: number
  chipEnablePullUp: number
  run: number
  sleep: number
  /** Power-down sleep by its level and hibernation by its own. */
  powerDown: Readonly<Record<number, number>>
  hibernation: readonly number[]
  /** What one comparator and both of them add. */
  comparators: readonly number[]
  /** The core's rail behind the converter and the regulator, and what they leave of the supply's power: 1.1 of 1.8 V, and 85 % of the converter, which is not published. */
  core: { volts: number; efficiency: number }
}
export type BlProfile = {
  family: "bl616"
  id: string
  name: string
  flash: { bytes: number }
  electrical: BlElectrical
}

const DROP = 0.33

/** BL616 datasheet 2.5, tables 5.1–5.3; currents from the reference manual 0.98, table 24.2 and §24.3.5; the pulls' resistance and the current of a waiting core are not published. */
export const BL616C50: BlProfile = {
  family: "bl616",
  id: "BL616C50",
  name: "BL616C50",
  flash: { bytes: 0x400000 },
  electrical: {
    vdd: 3.3,
    vddMin: 2.97,
    vddMax: 3.63,
    por: 2.4,
    inputThresholdsOfVdd: { rising: 0.7, falling: 0.3 },
    pinCurrentMax: 26.5e-3,
    pinVoltageMax: 3.63,
    tolerantPins: [21, 22, 28, 29],
    tolerantVoltageMax: 5.5,
    outputOhms: DROP / 9.2e-3,
    pullUpOhms: 50e3,
    pullDownOhms: 50e3,
    chipEnablePullUp: 33e3,
    run: 30e-3,
    sleep: 10e-3,
    powerDown: { 1: 930e-6, 2: 1400e-6, 3: 550e-6, 7: 540e-6, 15: 70e-6 },
    hibernation: [3.1e-6, 2.7e-6, 2.1e-6],
    comparators: [0, 7e-6, 10e-6],
    core: { volts: 1.1, efficiency: (0.85 * 1.1) / 1.8 },
  },
}
export const BL_CHIPS: BlProfile[] = [BL616C50]
export const blChipById = (id: string): BlProfile | undefined => BL_CHIPS.find((c) => c.id === id)
