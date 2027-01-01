import type { BoardLayout } from "../../src/schematic/boards/model"
import { sourceFor } from "../../src/schematic/boards/model"
import { markingWords, printOf, wordsBesideTheMarking } from "./print-evidence"

type PartPrints = Readonly<Record<string,Readonly<Record<string,string>>>>

export const partPrints: PartPrints = {
  "nodemcu-devkit": {
    U2: "CP2102", U4: "AMS1117 | 3.3 H915NK",
  },
  "nodemcu-v3": {
    U1: "AMS1117 | 3.3", U3: "CH340G", X1: "12.000 MHZ", C101: "107J", Q101: "J3Y", Q102: "J3Y", D101: "SL",
    R1: "224", R2: "01D", RN101: "103", RN102: "471", RN103: "103",
  },
  "d1-mini": {
    U4: "ESP8266EX | 442017", Y2: "26.000", D2: "SL",
  },
  "d1-r1": {
    U101: "CH340G", X1: "12.000", R101: "0", IC1: "LM358", D1: "SS24", D2: "SS24",
    L101: "4R7", C5: "100 | 16V", C7: "47 | 35V", U3: "AMS1117 | 3.3", C103: "100 | 16V", C104: "100 | 16V", R102: "471",
    R103: "471", R104: "103", R105: "103", R106: "103", R107: "103", R18: "103", R10: "103",
    R113: "103", R114: "103", R115: "103", R116: "103", R117: "103", R118: "224", R119: "104",
  },
  "d1-r2": {
    L101: "4R7", C5: "100 | 10V", C7: "47 | 35V",
  },
  "m0s-dock": {
    K1: "BOOT", U2: "BL616C50 | 2251-F2",
  },
  "pico-2": {
    D2: "LED", SW1: "BOOTSEL", U1: "RP2350A0A2 19 | P6B096.00  24", U2: "03", X1: "AEL12.0 | 4821",
  },
  "pico-2-w": {
    D2: "LED", SW1: "BOOTSEL", U1: "RP2350A0A2 25 | PAKV44.00  24", U2: "0E=9D | U1Q", U3: "VA4mH | JQ02CA", X1: "AEL12.0 | 4621",
  },
  "arduino-uno": {
    ICSP: "ICSP", D1: "M7", F1: "8", PC1: "47 | 25V", PC2: "47 | 25V", RESET: "RESET", "RESET-EN": "RST EN", RN1: "103", RN2: "102", RN3: "220",
    RN4: "102", ZU4: "ATMEGA328P U", L: "L", ON: "ON", RX: "RX", TX: "TX",
  },
  "arduino-nano": {
    IC3: "M328P", SW1: "RESET", L: "L", PWR: "ON", RX: "RX", TX: "TX",
  },
  "weact-blackpill": {
    D1: "KL3", KEY: "KEY", SW2: "BOOT0", SW3: "NRST", U1: "STM32F411CEU6", Y2: "25.000", D2: "C13", D3: "PWR",
    "U1 of weact-blackpill-f401ce": "STM32F401CEU6", "U1 of weact-blackpill-f401cc": "STM32F401CCU6",
  },
  "stm32f4-discovery": {
    P1: "P1", P2: "P2", B1: "User", B2: "Reset", R21: "0", R22: "0", R25: "0", R26: "0", R27: "0", R46: "0", R48: "0", R50: "0", R55: "0", R59: "0",
    R65: "0", U4: "STM32F4", U5: "302D", U6: "2141", U7: "CIRRUS | 43L22CNZ", X2: "8.000N1L", LD2: "LD2", LD3: "LD3", LD4: "LD4", LD5: "LD5",
    LD6: "LD6", LD7: "LD7", LD8: "LD8",
  },
  "nucleo-f429zi": {
    B1: "USER", B2: "RESET", R37: "0", R38: "0", SB2: "0", SB3: "0", SB5: "0", SB6: "0", SB12: "0", U8: "STM32F429ZIT6",
    "U8 of nucleo-f767zi": "STM32F767ZIT6",
    U9: "LAN8742A", U11: "KMS-1102NL", JP3: "JP3 | E5V | U5V | VIN-5V", LD1: "LD1", LD2: "LD2", LD3: "LD3", LD6: "LD6", LD7: "LD7", LD8: "LD8",
  },
  "nucleo-l476rg": {
    "U5 of nucleo-f446re": "STM32F446 | RET6U",
    B1: "USER", B2: "RESET", CN6: "POWER", CN8: "AIN", JP5: "PWR", JP6: "IDD", LD2: "LD2", LD3: "LD3", SB2: "0", U3: "LD50", U5: "STM32L476 | RGT6U",
    C16: "E106", C17: "C106", R10: "363", R11: "01A", R12: "103", R15: "01D", R16: "18B", R17: "0", R18: "0", R19: "0", R20: "01A", R21: "01A",
    R24: "01A", R25: "01A", R28: "472", R29: "01A", R30: "472", R31: "511", R32: "01B", R33: "103", R34: "0", R36: "0",
  },
  "olimex-stm32-e407": {
    JTAG: "JTAG", WKUP: "WKUP", RESET: "RESET", LED: "LED", PWR_LED: "PWR_LED", "3.3V_E": "3.3V_E", AGND_E: "AGND_E", AREF_EN: "AREF_EN",
    U1: "STM32F407ZGT6", U3: "LAN8710A", U14: "MP1584EN",
  },
  "olimex-stm32-h405": {
    JTAG: "JTAG", BUT: "BUT", Q1: "8.000", R1: "153", R9: "391", R12: "105", R15: "333", R28: "333", R29: "223", RESET: "RESET", U1: "STM32F405RGT6",
    USBP_E: "USBP_E", PWR: "PWR", STAT: "STAT",
  },
  "netduino-plus-2": {
    J2: "Digital I/O", J5: "Analog In", J6: "Power", C25: "100R10", D1: "MCC | SS15", F1: "F", Q2: "MAY", Q3: "MAY", Q4: "TR42", Q5: "TK5", Q6: "TK5",
    R3: "1.0", SW1: "BTN", T1: "Pulse | HX1198NL", U1: "269-5G", U2: "FS06", U3: "C25A", U4: "STM32F405 | RGT6", U5: "ENC28J60 | -I/SS", Y1: "250",
    D2: "PWR", D3: "LED", D7: "ACT",
  },
  "open746i-c": {
    "base:P1": "SPI | SPI2 | SPI1", "base:P2": "USART3", "base:P3": "QUADSPI", "base:P4": "I2C | I2C1 | I2C4", "base:P5": "I2S | I2S3 | I2S2",
    "base:P6": "SDMMC", "base:P7": "CAN1", "base:P8": "CAN2", "base:P9": "SAI1 | SAI1_A | SAI1_B", "base:P10": "ULPI", "base:P11": "ETH | 1 | 2",
    "base:P12": "8BIT FMC", "base:P13": "DCMI", "base:P22–P24": "3.3V | GND | 5V", "base:CN2": "POWER", "base:CN3": "AIN", "base:CN5": "ICSP",
    "base:U1": "CP2102", "core:U1": "STM32F746IGT6", "base:JMP1": "0", "base:R1": "472", "base:R2": "103", "base:R3": "102", "base:R4": "102",
    "base:R5": "103", "base:R6": "103", "base:PWRLED.R1": "102", "base:USERLED.R1": "102", "base:USERLED.R2": "102", "base:USERLED.R3": "102",
    "base:USERLED.R4": "102", "core:MCU.R1": "103", "core:PWRLED.R1": "102", "core:VBUSLED.R1": "102", "base:R9": "0", "base:H6": "0", "base:H7": "0",
    "base:H8": "0", "base:H9": "0", "base:H10": "0", "base:H11": "0", "base:H12": "0", "base:POW_LED1": "PWR", "base:D2": "RXD", "base:D1": "TXD",
    "base:USERLED1": "LED1", "base:USERLED2": "LED2", "base:USERLED3": "LED3", "base:USERLED4": "LED4", "core:POW_LED1": "PWR LED",
    "core:VBUS_LED1": "VBUS LED", "base:JMP2.1-2": "USART1 JMP | PA9 | TXD", "base:JMP2.3-4": "PA10 | RXD", "base:JMP2.5-6": "PA11 | CTS",
    "base:JMP2.7-8": "PA12 | RTS", "base:JMP3.1-2": "LED JMP | PB6 | LED1", "base:JMP3.3-4": "PB7 | LED2", "base:JMP3.5-6": "PH4 | LED3",
    "base:JMP3.7-8": "PI8 | LED4", "base:JMP4.1-2": "KEY JMP | A | PG2", "base:JMP4.3-4": "B | PG3", "base:JMP4.5-6": "C | PD4",
    "base:JMP4.7-8": "D | PD5", "base:JMP4.9-10": "CTR | PI11", "base:JMP5": "PB8 | PB9 | A5 | A4 | PF6 | PF7", "base:JMP6.1-2": "WAKEUP | PA0",
    "core:POWER JMP": "3.3V | 3.3V | VBAT | VREF+", "base:RESET": "RESET", "base:K1": "WAKEUP", "core:RESET": "RESET",
  },
  "keypad-4x4": {
    K11: "1", K12: "2", K13: "3", K14: "A", K21: "4", K22: "5", K23: "6", K24: "B", K31: "7", K32: "8", K33: "9", K34: "C", K41: "*", K42: "0",
    K43: "#", K44: "D",
  },
  "logic-analyser-8ch": {
    CASE: "CH0 | CH1 | CH2 | CH3 | CH4 | CH5 | CH6 | CH7 | GND | GND | Logic Analyzer | 8CH 24MHz",
  },
  "lx-lcbst": {
    L1: "100", D1: "SS34", U1: "MT3608", U2: "TP4056", U3: "DW03",
  },
  "ks0040": { U1: "10393", LED1: "led1", LED2: "led2", R1: "103 | R1", R2: "152 | R2", R3: "5R1 | R3", C1: "C1", C2: "C2" },
  "waveshare-gas": { DAT: "DAT", PWR: "PWR" },
  "waveshare-gas-mq-3": { DAT: "DAT", PWR: "PWR" },
  "rcwl-1601": {
    J1: "SCL | Rx | Tx | SDA",
  },
  "us-100": {
    Y1: "3.200",
  },
  "usb-i2c-spi-ch341a": {
    U1: "WCH | CH341A", U3: "AMS1117 | 3.3", Y1: "12.000",
  },
  "usb-uart-ch340g": {
    VIO: "5V | VCC | 3V3", U1: "CH340G", Y1: "12.000",
  },
  "usb-uart-cp2102": {
    U1: "SILABS | CP2102", TXL: "TXD", RXL: "RXD", PWR: "POWER",
  },
  "usb-uart-ft232rl": {
    U1: "FTDI | FT232RL", R4: "102",
  },
}

export function wordsByPart(layout: BoardLayout): Record<string,string> {
  const words: Record<string,string> = {}
  for (const model of layout.models) {
    const source = sourceFor(model)
    for (const part of layout.parts) {
      const text = [...markingWords(part,printOf(layout,part,source)),...wordsBesideTheMarking(part,source)].filter(Boolean).join(" | ")
      const ref = model === layout.models[0] || text === words[part.ref] ? part.ref : part.ref+" of "+model
      if (text) words[ref] = text
    }
  }
  return words
}

export function partPrintFaults(layouts: Readonly<Record<string,BoardLayout>>, prints: PartPrints = partPrints): string[] {
  return Object.entries(layouts).flatMap(([id,layout]) => {
    const drawn = wordsByPart(layout), read = prints[id] ?? {}
    return [...new Set([...Object.keys(drawn),...Object.keys(read)])].filter(ref => drawn[ref] !== read[ref])
      .map(ref => `${id} ${ref} draws "${drawn[ref] ?? ""}", the photo of this part reads "${read[ref] ?? ""}"`)
  })
}
