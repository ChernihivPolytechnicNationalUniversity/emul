import { assemblyHeader } from "../../src/schematic/boards/headers"
import { sourceFor, type BoardLayout } from "../../src/schematic/boards/model"
import { faultsOf, noted, onOurBase, onOurCore, ours, photo, printIn, showsPrint, textIn, type Source } from "./sources"

export interface PrintedNames { seen?: Source; document?: Source; why?: string; rows: readonly string[] }
export type NamesOnBoards = Readonly<Record<string,Readonly<Record<string,PrintedNames>>>>

export const readingRules = {
  "NAME": "read on a photo, on a board or on the drawing of its print",
  "[NAME]": "partly or fully hidden there, named by the document",
  "(NAME)": "not printed on the board, named by the document",
  "NAME=OURS": "a difference: the source has NAME, εmul draws OURS",
}

const netduinoSchematic = (at: string) => textIn("secretlabs-cw0034",at)
const um1974 = noted(textIn("st-um1974","table 17",undefined,53),"Same Zio names on the NUCLEO-F767ZI",textIn("st-um1974","table 19",undefined,61))
const olimexManual = (page: number) => textIn("olimex-h405-um","connector table",undefined,page)
const e407Sch = (at: string) => textIn("olimex-e407-sch",at,undefined,1)
const e407Silk = printIn("olimex-e407-brd","layers 21 and 25",1)
const noNames = "the board prints no names at this connector"
const wholeBase = onOurBase("whole top side under a microscope")
const serialLine = ours("the simulator's own serial line, not a contact of the board")
const ring = (file: Parameters<typeof photo>[0]): PrintedNames => ({ seen: photo(file),why: "kept by the owner on 2026-12-24",rows: ["PWR=5V IN=DIN OUT=DOUT GND"] })
const blackPill = photo("weact-blackpill")
const picoBack = noted(photo("pico-2-back"),"printed on the back, beside the same holes. The real rows are 17.78 mm apart, ours 25.4 mm")
const picoWBack = noted(photo("pico-2-w-back"),"printed on the back, beside the same holes. The real rows are 17.78 mm apart, ours 25.4 mm")
const discovery = photo("stm32f4-discovery")
const nucleo = photo("nucleo-f429zi")
const nucleo64 = photo("nucleo-l476rg")
const um1724 = noted(textIn("st-um1724","table 32",undefined,62),"Table 29 gives the F446RE assignments",textIn("st-um1724","table 29",undefined,59))
const netduino = photo("netduino-plus-2")

const fc22Names: PrintedNames = { seen: noted(photo("fc22-back"),"printed on the back, beside the same holes"),rows: ["VCC GND DO AO"] }
const gravityGasNames: PrintedNames = { document: textIn("dfrobot-mq-v2-sch","connector J1",undefined,1),why: "the board prints no names",rows: ["(GND) (5V) (OUT)"] }
const groveGasNames: PrintedNames = { seen: photo("grove-mq9"),document: textIn("seeed-grove-gas-sch","connector J2",undefined,1),rows: ["[SIG] [NC] [VCC] [GND]"],why: "the socket hides the first letters; the schematic calls SIG OUT" }
const waveshareGasNames: PrintedNames = { seen: photo("waveshare-mq-2"),rows: ["DOUT AOUT GND VCC"] }

export const printedNames: NamesOnBoards = {
  "nodemcu-devkit": {
    J1: { seen: photo("nodemcu-devkit"),rows: ["A0 RSV RSV SD3 SD2 SD1 CMD SD0 CLK GND 3V3 EN RST GND Vin"] },
    J2: { seen: photo("nodemcu-devkit"),rows: ["D0 D1 D2 D3 D4 3V3 GND D5 D6 D7 D8 RX TX GND 3V3"] },
    "loose pins": { document: serialLine,rows: ["(TX) (RX)"] },
  },
  "nodemcu-v3": {
    L: { seen: photo("nodemcu-v3"),rows: ["A0 G VU S3 S2 S1 SC S0 SK G 3V EN RST G VIN"] },
    R: { seen: photo("nodemcu-v3"),rows: ["D0 D1 D2 D3 D4 3V G D5 D6 D7 D8 RX TX G 3V"] },
    "loose pins": { document: serialLine,rows: ["(TX) (RX)"] },
  },
  "d1-mini": {
    L: { seen: photo("d1-mini"),rows: ["RST A0 D0 D5 D6 D7 D8 3V3"] },
    R: { seen: photo("d1-mini"),rows: ["TX RX D1 D2 D3 D4 GND 5V"] },
    "loose pins": { document: serialLine,rows: ["(TX) (RX)"] },
  },
  "m0s-dock": {
    J3: { seen: noted(photo("m0s-dock-back"),"printed on the back, in the column nearer the socket"),rows: ["IO16 IO14 IO12 IO10 5V GND"] },
    J2: { seen: noted(photo("m0s-dock-back"),"printed on the back, in the column nearer the pins"),rows: ["IO17 IO15 IO13 IO11 3V3 GND"] },
    J4: { seen: noted(photo("m0s-dock-back"),"printed on the back, beside the same holes"),document: textIn("sipeed-m0s-dock-sch","J4",undefined,1),rows: ["(GND) R T"] },
  },
  "pico-2": {
    L: { seen: picoBack,rows: ["GP0 GP1 GND GP2 GP3 GP4 GP5 GND GP6 GP7 GP8 GP9 GND GP10 GP11 GP12 GP13 GND GP14 GP15"] },
    R: { seen: picoBack,document: textIn("raspberrypi-pico-2","figure 2",undefined,5),why: "the short names of the maker's pinout for the three analog inputs",rows: ["VBUS VSYS GND 3V3_EN 3V3 ADC_VREF GP28_A2=GP28 AGND GP27_A1=GP27 GP26_A0=GP26 RUN GP22 GND GP21 GP20 GP19 GP18 GND GP17 GP16"] },
    J2: { seen: noted(photo("pico-2-back"),"printed on the back, above the same holes"),rows: ["SWCLK GND SWDIO"] },
  },
  "pico-2-w": {
    L: { seen: picoWBack,rows: ["GP0 GP1 GND GP2 GP3 GP4 GP5 GND GP6 GP7 GP8 GP9 GND GP10 GP11 GP12 GP13 GND GP14 GP15"] },
    R: { seen: picoWBack,document: textIn("raspberrypi-pico-2-w","figure 2",undefined,5),why: "the short names of the maker's pinout for the three analog inputs",rows: ["VBUS VSYS GND 3V3_EN 3V3 ADC_VREF GP28_A2=GP28 AGND GP27_A1=GP27 GP26_A0=GP26 RUN GP22 GND GP21 GP20 GP19 GP18 GND GP17 GP16"] },
    J2: { seen: noted(photo("pico-2-w-back"),"printed on the back, beside the same holes"),rows: ["SWCLK GND SWDIO"] },
  },
  "d1-r1": {
    IOH: { seen: photo("d1-r1"),document: textIn("wemos-d1-sch","IOH",undefined,1),rows: ["D15/SCL D14/SDA (NC) GND D13/SCK D12/MISO D11/MOSI D10/SS TX1/D9 D8"] },
    IOL: { seen: photo("d1-r1"),rows: ["D11/MOSI/D7 D12/MISO/D6 D13/SCK/D5 D14/SDA/D4 D15/SCL/D3 D2 TX→D1 RX←D0"] },
    POWER: { seen: photo("d1-r1"),document: textIn("wemos-d1-sch","POWER",undefined,1),rows: ["(NC) 5V RESET 3.3V 5V GND GND VIN"] },
    AD: { seen: photo("d1-r1"),document: textIn("wemos-d1-sch","AD",undefined,1),rows: ["A0 (NC) (NC) (NC) (NC) (NC)"] },
    "loose pins": { document: serialLine,rows: ["(TX) (RX)"] },
  },
  "d1-r2": {
    IOH: { seen: photo("d1-r2"),document: textIn("wemos-d1-r2-sch","IOH",undefined,1),rows: ["SCL/D1 SDA/D2 (NC) GND SCK/D5 MISO/D6 MOSI/D7 SS/D8 D7 D6"] },
    IOL: { seen: photo("d1-r2"),rows: ["D5 D4 D3 SDA/D2 SCL/D1 D0 TX RX"] },
    POWER: { seen: photo("d1-r2"),document: textIn("wemos-d1-r2-sch","POWER",undefined,1),rows: ["(NC) IOREF RST 3V3 5V GND GND VIN"] },
    AD: { seen: photo("d1-r2"),document: textIn("wemos-d1-r2-sch","AD",undefined,1),rows: ["A0 (NC) (NC) (NC) SDA SCL"] },
    JP2: { seen: photo("d1-r2"),rows: ["3V3 RX TX GND"] },
    JP1: { seen: photo("d1-r2"),rows: ["3V3 SCL SDA GND"] },
    "loose pins": { document: serialLine,rows: ["(TX) (RX)"] },
  },
  "arduino-uno": {
    AD: { seen: photo("arduino-uno"),rows: ["A0 A1 A2 A3 A4 A5"] },
    IOH: { seen: photo("arduino-uno"),document: textIn("arduino-a000066-cad","UNO-TH_Rev3e.sch, connector IOH"),rows: ["[SCL] [SDA] AREF GND 13 12 ~11 ~10 ~9 8"] },
    IOL: { seen: photo("arduino-uno"),rows: ["7 ~6 ~5 4 ~3 2 TX→1 RX←0"] },
    POWER: { seen: photo("arduino-uno"),document: noted(textIn("arduino-a000066-cad","UNO-TH_Rev3e.brd, element POWER"),"no signal reaches pad 1"),why: "contact 1 is not printed, NC says it is unconnected",rows: ["(unconnected)=NC IOREF RESET 3.3V 5V GND GND Vin"] },
    ICSP: { document: textIn("arduino-a000066-cad","UNO-TH_Rev3e.brd, element ICSP"),rows: ["(MISO) (SCK) (RESET)","(+5V) (MOSI) (GND)"] },
    "loose pins": { document: serialLine,rows: ["(TX) (RX)"] },
  },
  "arduino-nano": {
    J1: { seen: photo("arduino-nano"),rows: ["D12 D11 D10 D9 D8 D7 D6 D5 D4 D3 D2 GND RST RX0← TX1→"] },
    J2: { seen: photo("arduino-nano"),rows: ["D13 3.3V REF A0 A1 A2 A3 A4 A5 A6 A7 5V RST GND VIN"] },
    J4: { document: textIn("arduino-a000005-cad","NanoV3.3.brd, element J4"),why: "not printed, RST is the name the board prints for this net at J1 and J2",rows: ["(MISO) (SCK) (RESET)=RST","(+5V) (MOSI) (GND)"] },
    "loose pins": { document: serialLine,rows: ["(TX) (RX)"] },
  },
  "weact-blackpill": {
    P1: { seen: blackPill,rows: ["5V G 3V3 B10 B2 B1 B0 A7 A6 A5 A4 A3 A2 A1 A0 R C15 C14 C13 VB"] },
    P2: { seen: blackPill,rows: ["B12 B13 B14 B15 A8 A9 A10 A11 A12 A15 B3 B4 B5 B6 B7 B8 B9 5V G 3V3"] },
    P3: { seen: noted(blackPill,"the header hides the edge of the first letters"),rows: ["GND SCK DIO 3V3"] },
  },
  "stm32f4-discovery": {
    P1: { seen: discovery,rows: [
      "GND VDD GND PC1 PC3 PA1 PA3 PA5 PA7 PC5 PB1 GND PE7 PE9 PE11 PE13 PE15 PB11 PB13 PB15 PD9 PD11 PD13 PD15 GND",
      "GND VDD NRST PC0 PC2 PA0 PA2 PA4 PA6 PC4 PB0 PB2 PE8 PE10 PE12 PE14 PB10 PB12 PB14 PD8 PD10 PD12 PD14 NC GND"] },
    P2: { seen: discovery,rows: [
      "GND 5V 3V PH0 PC14 PE6 PE4 PE2 PE0 PB8 BOOT0 PB6 PB4 PD7 PD5 PD3 PD1 PC12 PC10 PA14 PA10 PA8 PC8 PC6 GND",
      "GND 5V 3V PH1 PC15 PC13 PE5 PE3 PE1 PB9 VDD PB7 PB5 PB3 PD6 PD4 PD2 PD0 PC11 PA15 PA13 PA9 PC9 PC7 GND"] },
  },
  "nucleo-f429zi": {
    CN7: { seen: nucleo,document: um1974,why: "kept for wiring on 2026-12-24: the board prints two names, ours is the Arduino number",rows: [
      "(D16) (D17) (D18) (D19) (D20) (D21) (D22) (D23) (D24) (D25)",
      "[SCL/D15]=D15 [SDA/D14]=D14 [AVDD] [GND] [SCK/D13]=D13 [MISO/D12]=D12 [PWM/MOSI/D11]=D11 [PWM/CS/D10]=D10 [PWM/D9]=D9 [D8]"] },
    CN8: { seen: nucleo,document: um1974,rows: ["NC IOREF NRST 3V3 5V GND GND VIN","(D43) (D44) (D45) (D46) (D47) (D48) (D49) (D50)"] },
    CN9: { seen: nucleo,document: um1974,rows: [
      "A0 A1 A2 A3 A4 A5 (D72) (D71) (D70) (D69) (D68) GND (D67) (D66) (D65)",
      "(D51) (D52) (D53) (D54) (D55) GND (D56) (D57) (D58) (D59) (D60) (D61) (D62) (D63) (D64)"] },
    CN10: { seen: nucleo,document: um1974,why: "kept for wiring on 2026-12-24: the board prints two names, ours is the Arduino number",rows: [
      "AVDD AGND GND (A6) (A7) (A8) (D26) (D27) (GND) (D28) (D29) (D30) (D31) GND (D32) (D33) (D34)",
      "[D7] [PWM/D6]=D6 [PWM/D5]=D5 [D4] [PWM/D3]=D3 [D2] [TX/D1]=D1 [RX/D0]=D0 (D42) (D41) (GND) (D40) (D39) (D38) (D37) (D36) (D35)"] },
    "loose pins": { document: serialLine,rows: ["(TX) (RX)"] },
  },
  "nucleo-l476rg": {
    CN5: { seen: nucleo64,rows: ["SCL/D15 SDA/D14 AVDD GND SCK/D13 MISO/D12 PWM/MOSI/D11 PWM/CS/D10 PWM/D9 D8"] },
    CN6: { seen: nucleo64,document: textIn("st-um1724","table 23",undefined,53),rows: ["(NC) IOREF NRST 3V3 5V GND GND VIN"] },
    CN7: { seen: nucleo64,document: um1724,why: "a dash there is an unconnected pin, NC here, and of the two pads named at 36 and 38 SB56 and SB51 bring out PC1 and PC0 as shipped",rows: [
      "(PC10) (PC12) (VDD) (BOOT0) (-)=NC (-)=NC (PA13) (PA14) (PA15) (GND) (PB7) (PC13) (PC14) (PC15) (PH0) (PH1) (VBAT) (PC2) (PC3)",
      "(PC11) (PD2) E5V GND (-)=NC (IOREF) (RESET) (+3.3V) (+5V) (GND) (GND) (VIN) (-)=NC (PA0) (PA1) (PA4) (PB0) (PC1/PB9)=PC1 (PC0/PB8)=PC0"] },
    CN8: { seen: nucleo64,rows: ["A0 A1 A2 A3 A4 A5"] },
    CN9: { seen: nucleo64,rows: ["D7 PWM/D6 PWM/D5 D4 PWM/D3 D2 TX/D1 RX/D0"] },
    CN10: { document: um1724,why: "a dash in the manual is labelled NC",rows: [
      "(PC9) (PB8) (PB9) (AVDD) (GND) (PA5) (PA6) (PA7) (PB6) (PC7) (PA9) (PA8) (PB10) (PB4) (PB5) (PB3) (PA10) (PA2) (PA3)",
      "(PC8) (PC6) (PC5) (U5V) (-)=NC (PA12) (PA11) (PB12) (PB11) (GND) (PB2) (PB1) (PB15) (PB14) (PB13) (AGND) (PC4) (-)=NC (-)=NC"] },
    "CN10 of nucleo-f446re": { document: textIn("st-um1724","table 29",undefined,59),why: "NC follows the manual, including pin 18 routed to VCAP_1 on MB1136 C-04",rows: [
      "(PC9) (PB8) (PB9) (AVDD) (GND) (PA5) (PA6) (PA7) (PB6) (PC7) (PA9) (PA8) (PB10) (PB4) (PB5) (PB3) (PA10) (PA2) (PA3)",
      "(PC8) (PC6) (PC5) (U5V) (-)=NC (PA12) (PA11) (PB12) (-)=NC (GND) (PB2) (PB1) (PB15) (PB14) (PB13) (AGND) (PC4) (-)=NC (-)=NC"] },
    CN11: { seen: noted(nucleo64,"one word beside both posts"),rows: ["GND GND"] },
    CN12: { seen: noted(nucleo64,"one word under both posts"),rows: ["GND GND"] },
    "loose pins": { document: serialLine,rows: ["(TX) (RX)"] },
  },
  "olimex-stm32-e407": {
    PD: { document: e407Sch("connector PD"),why: noNames,rows: ["(3.3V) (PD0) (NC) (PD4) (PD6) (PD8) (PD10) (PD12) (PD14) (+5V)=5V","(GND) (PD1) (PD3) (PD5) (PD7) (PD9) (PD11) (PD13) (PD15) (GND)"] },
    PE: { document: e407Sch("connector PE"),why: noNames,rows: ["(3.3V) (PE0) (PE2) (PE4) (PE6) (PE8) (PE10) (PE12) (PE14) (+5V)=5V","(GND) (PE1) (PE3) (PE5) (PE7) (PE9) (PE11) (PE13) (PE15) (GND)"] },
    PF: { document: e407Sch("connector PF"),why: noNames,rows: ["(GND) (PF15) (PF13) (PF11) (PF9) (PF7) (PF5) (PF3) (PF1) (GND)","(+5V)=5V (PF14) (PF12) (PF10) (PF8) (PF6) (PF4) (PF2) (PF0) (3.3V)"] },
    PG: { document: e407Sch("connector PG"),why: noNames,rows: ["(GND) (PG15) (NC) (NC) (PG9) (PG7) (PG5) (PG3) (PG1) (GND)","(+5V)=5V (NC) (PG12) (NC) (PG8) (PG6) (PG4) (PG2) (PG0) (3.3V)"] },
    CON1: { seen: e407Silk,rows: ["RST 3V3 5V GND GND VIN"] },
    CON2: { seen: e407Silk,rows: ["A0 A1 A2 A3 A4 A5"] },
    CON3: { seen: e407Silk,rows: ["D7 D6 D5 D4 D3 D2 D1 D0"] },
    CON4: { seen: e407Silk,rows: ["AREF GND D13 D12 D11 D10 D9 D8"] },
    BOOT: { document: e407Sch("connector BOOT"),why: "the names are on the back of the board",rows: ["(TX3) (RX3) (GND) (3.3V)"] },
    "3V_BAT": { document: e407Sch("connector 3V_BAT"),why: "the signs are on the back of the board",rows: ["(GND) (+)"] },
    UEXT: { document: e407Sch("connector UEXT"),why: noNames,rows: ["(3.3V) (TX) (SCL) (MISO) (SCK)","(GND) (RX) (SDA) (MOSI) (CS)"] },
    "loose pins": { document: e407Sch("test point GND_PIN"),why: "the board prints the designator GND_PIN beside it",rows: ["(GND)"] },
    JTAG: { document: e407Sch("connector JTAG"),why: noNames,rows: ["(3.3V) (TRST) (TDI) (TMS) (TCK) (RTCK) (TDO) (RST) (NC) (5V)","(3.3V) (GND) (GND) (GND) (GND) (GND) (GND) (GND) (GND) (GND)"] },
  },
  "olimex-stm32-h405": {
    EXT1: { document: olimexManual(19),rows: [
      "(PA8) (PA9) (GND) (PC10) (PC12) (PB5) (PA6) (PB8) (PA5) (PC1) (PA7) (PC13) (PB1)",
      "(PA11) (PA12) (3.3V) (PA10) (PC11) (PD2) (PB6) (PB7) (PB9) (PC0) (PB0) (VBAT) (RST)"] },
    EXT2: { document: olimexManual(20),rows: [
      "(GND) (+5V_USB) (PC7) (PB15) (PB12) (PB11) (PC5) (PA4) (PC3) (PA2) (3.3V) (AGND) (VDDA)",
      "(VIN) (PC9) (PC8) (PC6) (PB14) (PB13) (PB10) (PC4) (PA3) (PA1) (GND) (PA0) (PC2)"] },
    JTAG: { document: { ...olimexManual(18),also: textIn("olimex-h405-sch","connector JTAG") },why: "the schematic wins over the manual: 10 kΩ to GND at 11 and 17, the supply input through D2 at 19",rows: [
      "(3.3V) (TRST) (TDI) (TMS) (TCK) (GND)=RTCK+10k→GND (TDO) (RST) (GND)=NC+10k→GND (GND)=5V",
      "(3.3V) (GND) (GND) (GND) (GND) (GND) (GND) (GND) (GND) (GND)"] },
  },
  "netduino-plus-2": {
    J2: { seen: netduino,rows: ["7 6 5 4 3 2 1 0"] },
    J4: { seen: netduino,document: netduinoSchematic("J4 pin 8"),rows: ["SC SD (AREF) GND 13 12 11 10 9 8"] },
    J5: { seen: netduino,why: "kept for wiring on 2026-12-24: the board prints the digits under Analog In",rows: ["0=A0 1=A1 2=A2 3=A3 4=A4 5=A5"] },
    J6: { seen: netduino,document: netduinoSchematic("J6 pin 1"),why: "contact 1 is not printed, the schematic writes N/C",rows: ["(N/C)=NC IOREF /RESET 3V3 5V GND GND VIN"] },
  },
  "open746i-c": {
    P1: { seen: wholeBase,rows: ["3.3V GND MISO MOSI SCK NSS","3.3V GND MISO MOSI SCK NSS"] },
    P2: { seen: wholeBase,rows: ["CK RTS CTS TX RX GND 3.3V"] },
    P3: { seen: photo("open746i-c-base"),rows: ["3.3V GND D0 D1 CLK CD D2 D3"] },
    P4: { seen: wholeBase,rows: ["SMBA SCL SDA GND 3.3V","SMBA SCL SDA GND 3.3V"] },
    P5: { seen: wholeBase,why: "kept for wiring on 2026-12-24: ours are the short or functional names",rows: [
      "3.3V GND NC NC I2S_CLK=CK I2S_WS=WS I2S_SD=SD I2S_MCK=MCK",
      "3.3V GND SDA SCL I2S_CLK=CK I2S_WS=WS I2S_SD=SD I2S_MCK=MCK"] },
    P6: { seen: photo("open746i-c-base"),rows: ["3.3V GND D0 CMD CLK D3 D2 D1 CD"] },
    P7: { seen: wholeBase,rows: ["CANTX CANRX GND 3.3V"] },
    P8: { seen: wholeBase,rows: ["CANTX CANRX GND 3.3V"] },
    P9: { seen: wholeBase,why: "kept for wiring on 2026-12-24: ours are the short or functional names",rows: [
      "3.3V GND NC NC SAI1_SCK=SCK_A SAI1_FS=FS_A SAI1_SD=SD_A SAI1_MCLK=MCLK_A",
      "3.3V GND SDA SCL SAI1_SCK=SCK_B SAI1_FS=FS_B SAI1_SD=SD_B SAI1_MCLK=MCLK_B"] },
    P10: { seen: wholeBase,why: "kept for wiring on 2026-12-24: ours are the short or functional names",rows: [
      "5V 5V NC NC CLKOUT=CK DIR NXT STP GND 3.3V",
      "DATA0=D0 DATA1=D1 DATA2=D2 DATA3=D3 DATA4=D4 DATA5=D5 DATA6=D6 DATA7=D7 GND 3.3V"] },
    P11: { seen: wholeBase,why: "kept for wiring on 2026-12-24: ours are the short or functional names",rows: ["3.3V GND MDIO REF/CLK=REFCLK RXD0 TXEN TXD1","3.3V GND MDC CRS=CRSDV RXD1 TXD0 NC"] },
    P12: { seen: wholeBase,why: "kept for wiring on 2026-12-24: ours are the short or functional names",rows: [
      "NC NC A16=CLE A17=ALE R/B=NWT WE=NWE RE=NOE CE=NCE GND 3.3V",
      "D7 D6 D5 D4 D3 D2 D1 D0 GND 3.3V"] },
    P13: { seen: wholeBase,rows: [
      "D12 D10 D8 PWDN D0 D2 D4 D6 XCLK HSYNC SIOD GND",
      "D13 D11 D9 RESET D1 D3 D5 D7 PIXCLK VSYNC SIOC 3.3V"] },
    P18: { seen: wholeBase,rows: [
      "3.3V PH3 PA2 PA0 PC2 PC0 PH1 PF10 PF8 PF6 PF4 PF2 PF0 PI10 PC15 PC13 PE5 PE3",
      "GND PH2 PA1 PC3 PC1 PH0 PF9 PF7 PF5 PF3 PF1 PI11 PI9 PC14 PI8 PE6 PE4 PE2"] },
    P19: { seen: wholeBase,rows: [
      "PH11 PH9 PH7 PB11 PE15 PE13 PE11 PE9 PE7 PG0 PF14 PF12 PB2 PB0 PC4 PA6 PA4 PH5",
      "PH10 PH8 PH6 PB10 PE14 PE12 PE10 PE8 PG1 PF15 PF13 PF11 PB1 PC5 PA7 PA5 PA3 PH4"] },
    P20: { seen: noted(wholeBase,"the core module covers some digits, they come from the photo",photo("open746i-c-base")),rows: [
      "PH12 PB13 PB15 PD9 PD11 PD13 PD15 PG3 PG5 PG7 PC6 PC8 PA8 PA10 PA12 PH14 PI0 3.3V",
      "PB12 PB14 PD8 PD10 PD12 PD14 PG2 PG4 PG6 PG8 PC7 PC9 PA9 PA11 PA13 PH13 PH15 PI1"] },
    P21: { seen: noted(wholeBase,"the core module covers some digits, they come from the photo",photo("open746i-c-base")),rows: [
      "PI2 PI3 PA15 PC11 PD0 PD2 PD4 PD6 PG9 PG11 PG13 PG15 PB4 PB6 PB9 PE1 PI4 PI6",
      "PA14 PC10 PC12 PD1 PD3 PD5 PD7 PG10 PG12 PG14 PB3 PB5 PB7 PB8 PE0 PI5 PI7 5V"] },
    "P22–P24": { seen: wholeBase,rows: ["3.3V 3.3V 3.3V 3.3V","GND GND GND GND","5V 5V 5V 5V"] },
    CN1: { seen: wholeBase,rows: ["SCL/D15 SDA/D14 AVDD GND SCK/D13 MISO/D12 PWM/MOSI/D11 PWM/CS/D10 PWM/D9 D8"] },
    CN2: { seen: wholeBase,rows: ["NC IOREF NRST 3.3V 5V GND GND VIN"] },
    CN3: { seen: wholeBase,rows: ["A0 A1 A2 A3 A4 A5"] },
    CN4: { seen: wholeBase,rows: ["D7 PWM/D6 PWM/D5 D4 PWM/D3 D2 TX/D1 RX/D0"] },
    CN5: { seen: wholeBase,rows: ["GND MOSI VCC","NRST CLK MISO"] },
    "loose pins": { seen: onOurCore("whole top side under a microscope"),rows: ["BOOT0"] },
  },
  "fc22": { J1: fc22Names },
  "fc22-mq-3": { J1: fc22Names },
  "fc22-mq-9": { J1: fc22Names },
  "gravity-gas": { J1: gravityGasNames },
  "gravity-gas-red": { J1: gravityGasNames },
  "gravity-gas-mq-9b": { J1: gravityGasNames },
  "grove-gas": { J2: groveGasNames },
  "grove-gas-red": { J2: groveGasNames },
  "ks0040": { J1: { seen: photo("ks0040-pins"),rows: ["VCC GND DO AO"] } },
  "waveshare-gas": { J1: waveshareGasNames },
  "waveshare-gas-mq-3": { J1: waveshareGasNames },
  "hc-sr04": { J1: { seen: photo("hc-sr04"),rows: ["Vcc Trig Echo Gnd"] } },
  "hc-sr04p": { J1: { seen: noted(photo("hc-sr04p"),"the header hides the edge of the first letters"),rows: ["Vcc Trig Echo Gnd"] } },
  "rcwl-1601": { J1: { seen: photo("adafruit-4742"),rows: ["Vcc Trig+SCL+Rx Echo+Tx+SDA Gnd"] } },
  "us-100": { J1: { seen: noted(photo("adafruit-4019-front"),"the transducer hides the end of Vcc"),rows: ["Vcc Trig/Tx Echo/Rx GND GND"] } },
  "jsn-sr04t": { J1: { seen: photo("jsn-sr04t-board"),rows: ["5V Trig Echo GND"] } },
  "parallax-ping": { J1: { seen: photo("parallax-28015"),rows: ["GND 5V SIG"] } },
  "lcd-1602": { "16-pin header": { seen: photo("lcd-1602"),rows: ["VSS VDD VO RS RW E D0 D1 D2 D3 D4 D5 D6 D7 A K"] } },
  "lcd-1602-i2c": { J1: { seen: photo("lcd-1602-i2c"),rows: ["GND VCC SDA SCL"] } },
  "oled-ssd1306-i2c": { J1: { seen: photo("oled-ssd1306-i2c"),rows: ["GND VCC SCL SDA"] } },
  "oled-ssd1306-i2c-32": { J1: { seen: photo("oled-ssd1306-i2c-32"),document: textIn("eastrising-oled-091","drawing 3.1 on p. 6, table 4.1 on p. 8"),why: "the names agree, the board is 38.8 mm long instead of 38 so that the holes stand on the grid",rows: ["SDA SCL VCC GND"] } },
  "oled-ssd1306-spi": { J1: { seen: photo("oled-ssd1306-spi"),rows: ["GND VCC D0 D1 RES DC CS"] } },
  "ky-040": { J1: { seen: photo("ky-040"),rows: ["CLK DT SW + GND"] } },
  "keypad-4x4": { "8-pin header": { document: textIn("parallax-27899","figure 1"),rows: ["(R1) (R2) (R3) (R4) (C1) (C2) (C3) (C4)"] } },
  "logic-analyser-8ch": { "2×5 header": { seen: photo("logic-analyser-8ch"),rows: ["CH0 CH2 CH4 CH6 GND","CH1 CH3 CH5 CH7 GND"] } },
  "lcd7-f": {
    FFC: { document: textIn("waveshare-lcd7f-sch","connector JP1"),why: "the cable prints no names, ours are the short forms",rows: [
      "(B0) (B1) (B2) (B3) (B4) (B5) (B6) (B7) (GND) (CLK) (DISP) (HSYNC)=HS (VSYNC)=VS (DE) (PWM)=BL (GND) (TP_SDA)=SDA (TP_SCL)=SCL (TP_RST)=RST (TP_INT)=INT",
      "(VDD5V)=5V (VDD5V)=5V (GND) (VDD3.3V)=3V3 (R0) (R1) (R2) (R3) (R4) (R5) (R6) (R7) (G0) (G1) (G2) (G3) (G4) (G5) (G6) (G7)"] },
  },
  "usb-i2c-spi-ch341a": { P1: { seen: photo("usb-i2c-spi-ch341a"),rows: ["VCC GND CS0 CS1 CS2 SCK MOSI MISO","VCC SDA SCL GND VCC TXD RXD GND"] } },
  "usb-uart-ch340g": { UART: { seen: printIn("evelta-ch340g","photograph of the back",2),rows: ["TXD RXD GND"] } },
  "usb-uart-cp2102": { UART: { seen: photo("usb-uart-cp2102"),rows: ["DTR RXD TXD +5V GND 3V3"] } },
  "usb-uart-ft232rl": { UART: { seen: photo("usb-uart-ft232rl"),document: textIn("tronisoft-ft232","pin definition"),rows: ["[DTR] [RX] [TX] [VCC] [CTS] [GND]"] } },
  "led-ring-12": { "loose pins": ring("led-ring-12") },
  "led-ring-16": { "loose pins": ring("led-ring-16") },
  "led-ring-24": { "loose pins": ring("led-ring-24") },
  "led-stick-8": { "loose pins": { seen: printIn("adafruit-neostick-cad","bottom silkscreen"),why: "kept by the owner on 2026-12-24",rows: ["5VDC=5V DIN DOUT GND"] } },
  "led-matrix-8x8": { "loose pins": { seen: printIn("adafruit-neomatrix-cad","bottom silkscreen"),rows: ["5V DIN DOUT GND"] } },
  "lx-lcbst": { "loose pins": { seen: { ...photo("lx-lcbst-back"),also: photo("lx-lcbst-back-shop") },why: "the names agree, but IN− and IN+ are pads on the back under the socket and stand beside it here, and the second VO+ and VO− pair on the back is not drawn",rows: ["VO+ VO− B+ B− IN− IN+"] } },
}

interface Contact { ours: string; needs: "seen" | "document"; differs: boolean }

function contactOf(token: string): Contact {
  const [,read,ours] = /^(\[[^\]]+\]|\([^)]+\)|.[^=]*)(?:=(.+))?$/.exec(token)!
  const documented = /^[[(].*[\])]$/.test(read)
  return { ours: ours ?? (documented ? read.slice(1,-1) : read),needs: documented ? "document" : "seen",differs: ours !== undefined }
}

function drawnNames(layout: BoardLayout, model: string): Map<string,string[][]> {
  const source = sourceFor(model), drawn = new Map<string,string[][]>()
  const loose: { x: number; y: number; label: string }[] = []
  for (const part of layout.parts) {
    if (part.kind === "Pin") loose.push({ x: part.x,y: part.y,label: source.pins.find(pin => pin.id === part.bind)!.label ?? part.bind })
    if (part.kind === "PinHeader") drawn.set(part.ref.replace(/^\w+:/,""),assemblyHeader(source,part).rows.map(row => row.map(pin => [pin.label,pin.secondaryLabel,...pin.branches ?? []].filter(Boolean).join("+"))))
  }
  if (loose.length) drawn.set("loose pins",[loose.sort((a,b) => a.y-b.y || a.x-b.x).map(({ label }) => label)])
  return drawn
}

const missingSource = { seen: "names no photo, board or drawing the names were read from",document: "names no document" }

function sourceFaults({ seen,document,why }: PrintedNames, contacts: readonly Contact[]): string[] {
  const given = { seen,document }
  return [
    ...(["seen","document"] as const).filter(kind => !given[kind] && contacts.some(({ needs }) => needs === kind)).map(kind => missingSource[kind]),
    ...seen && !showsPrint(seen) ? ["reads printed names from a source that does not show the board"] : [],
    ...[seen,document].flatMap(source => source ? faultsOf(source) : []),
    ...contacts.some(({ differs }) => differs) && !why?.trim() ? ["has a difference without a reason"] : [],
  ]
}

function headerFaults(names: PrintedNames, drawn: string[][]): string[] {
  const rows = names.rows.map(row => row.split(" ").map(contactOf))
  const counts = rows.length !== drawn.length || rows.some((row,i) => row.length !== drawn[i].length)
  return [
    ...sourceFaults(names,rows.flat()),
    ...counts ? [`lists ${rows.map(row => row.length).join("+")} contacts, the board draws ${drawn.map(row => row.length).join("+")}`]
      : rows.flatMap((row,i) => row.flatMap(({ ours },j) => ours === drawn[i][j] ? [] : [`row ${i+1} contact ${j+1} is "${ours}" in the source, the board draws "${drawn[i][j]}"`])),
  ]
}

export function printedNameFaults(layouts: Readonly<Record<string,BoardLayout>>, printed: NamesOnBoards = printedNames): string[] {
  const boards = Object.entries(layouts).flatMap(([id,layout]) => {
    const unused = new Set(Object.keys(printed[id] ?? {}))
    const faults = layout.models.flatMap(model => [...drawnNames(layout,model)].flatMap(([ref,rows]) => {
      const variant = ref+" of "+model
      const key = printed[id]?.[variant] ? variant : ref
      unused.delete(key)
      const names = printed[id]?.[key]
      return (names ? headerFaults(names,rows) : ["has no printed names: read them from a photo, a board or a document into printed-names.ts"]).map(fault => `${model} ${ref} ${fault}`)
    }))
    return [
      ...faults,
      ...[...unused].map(ref => `${id} has no ${ref}, but printed-names.ts lists it`),
    ]
  })
  return [...boards,...Object.keys(printed).filter(id => !layouts[id]).map(id => `there is no board ${id}, but printed-names.ts lists it`)]
}
