export type RpElectrical = {
  vdd: number
  vddMin: number
  vddMax: number
  por: number
  inputThresholdsOfVdd: { rising: number; falling: number }
  /** The most all the GPIO pins may source together, and the most they may sink. */
  pinsTotalMax: number
  pinVoltageMax: number
  /** What a digital pin takes while the chip has no supply. */
  unpoweredPinMax: number
  analogPinAboveVdd: number
  /** An output's resistance to each rail at each drive strength. */
  outputOhms: readonly { high: number; low: number }[]
  pullUpOhms: number
  pullDownOhms: number
  runPullUp: number
  run: number
  secondCore: number
  sleep: number
  dormant: number
  powerDown: number
  /** The core's rail and what the converter that makes it gives of the power it takes. */
  core: { volts: number; voltsMax: number; efficiency: number }
}

/** The GPIOs that go to a board's CYW43439 instead of to its edge. */
export type RadioPins = { power: number; data: number; select: number; clock: number }

export type RpProfile = {
  family: "rp2350"
  id: string
  name: string
  flash: { bytes: number }
  /** The crystal and the supplies stand on the field, and its flash answers only while it has one. */
  bare?: true
  /** The pads the ADC reads. */
  adcPads: readonly number[]
  electrical: RpElectrical
  radio?: RadioPins
}

const middle = (low: number, high: number) => (low + high) / 2

export const RP2350A: RpProfile = {
  family: "rp2350",
  id: "RP2350A",
  name: "RP2350A",
  flash: { bytes: 0x400000 },
  adcPads: [26, 27, 28, 29],
  electrical: {
    vdd: 3.3,
    vddMin: 1.62,
    vddMax: 3.63,
    por: 1.62,
    inputThresholdsOfVdd: { rising: 2 / 3.3, falling: 0.8 / 3.3 },
    pinsTotalMax: 100e-3,
    pinVoltageMax: 5.5,
    unpoweredPinMax: 3.63,
    analogPinAboveVdd: 0.5,
    outputOhms: [2e-3, 4e-3, 8e-3, 12e-3].map((amps) => ({ high: (3.3 - 2.62) / amps, low: 0.5 / amps })),
    pullUpOhms: middle(32e3, 86e3),
    pullDownOhms: middle(36e3, 113e3),
    runPullUp: 50e3,
    run: 38.7e-3 / 3.3,
    secondCore: 3e-3,
    sleep: 4e-3,
    dormant: 300e-6,
    powerDown: 166e-6,
    core: { volts: 1.1, voltsMax: 1.21, efficiency: 0.7 },
  },
}

/** The RP2350A of a Pico 2 W with the radio chip wired to it (Pico 2 W datasheet, 2.1). */
export const RP2350A_CYW43439: RpProfile = { ...RP2350A, id: "RP2350A+CYW43439", radio: { power: 23, data: 24, select: 25, clock: 29 } }

/** The bare RP2350A: up to 16 MB on its QSPI pins (RP2350 datasheet, §1). */
export const RP2350A_BARE: RpProfile = { ...RP2350A, id: "RP2350A+QSPI", flash: { bytes: 0x1000000 }, bare: true }
/** The RP2354A: the same die with a 2 MB W25Q16JVWI in its package (RP2350 datasheet, §14.3). */
export const RP2354A: RpProfile = { ...RP2350A, id: "RP2354A", name: "RP2354A", flash: { bytes: 0x200000 }, bare: true }

export const RP_CHIPS: RpProfile[] = [RP2350A, RP2350A_CYW43439, RP2350A_BARE, RP2354A]
export const rpChipById = (id: string): RpProfile | undefined => RP_CHIPS.find((c) => c.id === id)
export const RP_RAM = { addr: 0x20000000, size: 0x82000 }
