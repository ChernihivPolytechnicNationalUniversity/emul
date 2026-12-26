import type { BoardPin } from "./board-def"

type Line = [label: string, mcu?: string, signal?: string, fn?: string, note?: string]

const lines: Line[] = [
  ["5V"],
  ["5V"],
  ["GND"],
  ["3V3"],
  ["R0", "PH2", "LTDC_R0"],
  ["R1", "PH3", "LTDC_R1"],
  ["R2", "PH8", "LTDC_R2"],
  ["R3", "PH9", "LTDC_R3"],
  ["R4", "PH10", "LTDC_R4"],
  ["R5", "PC0", "LTDC_R5"],
  ["R6", "PB1", "LTDC_R6"],
  ["R7", "PG6", "LTDC_R7"],
  ["G0", "PE5", "LTDC_G0"],
  ["G1", "PE6", "LTDC_G1"],
  ["G2", "PH13", "LTDC_G2"],
  ["G3", "PG10", "LTDC_G3"],
  ["G4", "PH15", "LTDC_G4"],
  ["G5", "PI0", "LTDC_G5"],
  ["G6", "PI1", "LTDC_G6"],
  ["G7", "PI2", "LTDC_G7"],
  ["B0", "PE4", "LTDC_B0"],
  ["B1", "PG12", "LTDC_B1"],
  ["B2", "PD6", "LTDC_B2"],
  ["B3", "PG11", "LTDC_B3"],
  ["B4", "PI4", "LTDC_B4"],
  ["B5", "PI5", "LTDC_B5"],
  ["B6", "PI6", "LTDC_B6"],
  ["B7", "PI7", "LTDC_B7"],
  ["GND"],
  ["CLK", "PG7", "LTDC_CLK"],
  ["3V3", undefined, "LCD_DISP", undefined, "DISP: the board ties it to 3.3 V, so the backlight is on whenever the board is"],
  ["HS", "PI10", "LTDC_HSYNC"],
  ["VS", "PI9", "LTDC_VSYNC"],
  ["DE", "PF10", "LTDC_DE"],
  ["BL", "PA3", "LCD_PWM", "TIM2_CH4", "Backlight PWM (the demos drive it as a GPIO)"],
  ["GND"],
  ["SDA", "PD13", "TP_SDA", "I2C4_SDA", "Touch controller; the demos bit-bang it"],
  ["SCL", "PD12", "TP_SCL", "I2C4_SCL"],
  ["RST", "PD11", "TP_RST", "I/O", "Touch controller reset"],
  ["INT", "PD7", "TP_INT", "I/O", "Touch controller interrupt"],
]

export const LCD_LINES_PER_ROW = 20

export const lcdPins: BoardPin[] = lines.map(([label,mcu,signal,fn,note],i) => ({
  id: "P15-"+(i+1), label, side: "bottom", labelAt: i < LCD_LINES_PER_ROW ? "top" : "bottom",
  kind: label === "GND" ? "gnd" : label === "3V3" || label === "5V" ? "power" : "digital",
  mcu, signal, fn, connector: "P15", connectorPin: i+1, note, printed: true,
}))
