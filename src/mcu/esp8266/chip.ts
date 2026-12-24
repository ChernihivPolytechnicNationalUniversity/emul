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

export type EspProfile = {
  family: "esp8266"
  id: string
  name: string
  flashBytes: number
  electrical: EspElectrical
}

export const ESP8266EX: EspProfile = {
  family: "esp8266",
  id: "ESP8266EX",
  name: "ESP8266EX",
  flashBytes: 0x400000,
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

export const ESP_CHIPS: EspProfile[] = [ESP8266EX]
export const espChipById = (id: string): EspProfile | undefined => ESP_CHIPS.find((c) => c.id === id)
export const ESP_DATA_RAM = { addr: 0x3ffe8000, size: 0x18000 }
