export type EspElectrical = {
  vdd: number
  vddMin: number
  vddMax: number
  por: number
  inputThresholdsOfVdd: { rising: number; falling: number }
  pinCurrentMax: number
  outputLowOfVdd: number
  outputHighOfVdd: number
  modemSleep: number
  lightSleep: number
  deepSleep: number
  receive: number
}

export type EspFlash = { bytes: number; id: number; header: readonly [number, number, number, number] }

export type EspProfile = {
  family: "esp8266"
  id: string
  name: string
  flash: EspFlash
  heldLow?: readonly number[]
  electrical: EspElectrical
}

export const ESP8266EX: EspProfile = {
  family: "esp8266",
  id: "ESP8266EX",
  name: "ESP8266EX",
  flash: { bytes: 0x400000, id: 0x1640ef, header: [0xe9, 0x01, 0x02, 0x40] },
  electrical: {
    vdd: 3.3,
    vddMin: 2.5,
    vddMax: 3.6,
    por: 2.5,
    inputThresholdsOfVdd: { rising: 0.75, falling: 0.25 },
    pinCurrentMax: 12e-3,
    outputLowOfVdd: 0.1,
    outputHighOfVdd: 0.8,
    modemSleep: 15e-3,
    lightSleep: 0.9e-3,
    deepSleep: 20e-6,
    receive: 56e-3,
  },
}

export const ESP8266EX_1MB: EspProfile = {
  ...ESP8266EX,
  id: "ESP8266EX-1MB",
  flash: { bytes: 0x100000, id: 0x1440ef, header: [0xe9, 0x01, 0x03, 0x20] },
  heldLow: [15],
}

export const ESP_CHIPS: EspProfile[] = [ESP8266EX, ESP8266EX_1MB]
export const espChipById = (id: string): EspProfile | undefined => ESP_CHIPS.find((c) => c.id === id)
export const ESP_DATA_RAM = { addr: 0x3ffe8000, size: 0x18000 }
export const RESET_PULLUPS = (1 << 0) | (1 << 1) | (1 << 2) | (1 << 3) | (1 << 12) | (1 << 13) | (1 << 14) | (1 << 15)
