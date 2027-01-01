import { boardMarks, type BoardPrint } from "../../src/schematic/boards/printing"
import { assemblyHeader } from "../../src/schematic/boards/headers"
import { sourceFor, type BoardLayout, type Placement } from "../../src/schematic/boards/model"
import type { ComponentDef } from "../../src/schematic/types"
import { faultsOf, noted, onOurBase, onOurCore, ours, photo, printIn, showsPrint, textIn, type Cited, type Source } from "./sources"

type Evidence = Readonly<Record<string,Readonly<Record<string,Source>>>>

const readFrom = (source: Source, ...texts: string[]) => Object.fromEntries(texts.map(text => [text,source]))
const olimexCover = printIn("olimex-h405-um","cover photograph",1)
const e407Silk = printIn("olimex-e407-brd","layers 21 and 25",1)
const socket = ours("names the socket in the drawing, not printed on the board")
const weactHeading = textIn("weact-minif4x1-readme","heading","STM32F401CCU6 / STM32F401CEU6 / STM32F411CEU6 Core Board")

const gravityGasPrint = readFrom(photo("gravity-sen0132"),"Gas Sensor V2","MAX","A","logo dfrobotGas","logo turnArrow")
const waveshareGasPrint = readFrom(photo("waveshare-mq-2"),"Gas Sensor","DAT","PWR","logo wave","logo registered","logo waveCloud")

export const printEvidence: Evidence = {
  "nodemcu-devkit": {
    ...readFrom(photo("nodemcu-devkit"),"RST"),
    ...readFrom(photo("nodemcu-devkit"),"FLASH","CP2102","AMS1117","3.3 H915NK"),
    ...readFrom(socket,"port Micro-USB"),
  },
  "nodemcu-v3": {
    ...readFrom(photo("nodemcu-v3"),"RST"),
    ...readFrom(photo("nodemcu-v3"),"Ver 0.1","LoLin","FLASH","+","AMS1117","3.3","CH340G","12.000 MHZ"),
    ...readFrom(photo("nodemcu-v3"),"107J","J3Y","SL","224","01D","103","471"),
    ...readFrom(socket,"port Micro-USB"),
  },
  "d1-mini": {
    ...readFrom(photo("d1-mini"),"D1 mini","4MB","RESET","USB","ESP8266EX","442017","26.000","SL","logo resetArrow","logo usbArrow","logo flashArrow"),
    ...readFrom(socket,"port Micro-USB"),
  },
  "d1-r1": {
    ...readFrom(photo("d1-r1"),"RESET","ON","SCK","D1","WiFi","CH340G","12.000","0","LM358","SS24","4R7"),
    ...readFrom(photo("d1-r1"),"100","16V","47","35V","AMS1117","3.3","471","103","224","104"),
    ...readFrom(socket,"port Micro-USB"),
  },
  "d1-r2": {
    ...readFrom(photo("d1-r2"),"GND","TX","RX"),
    ...readFrom(photo("d1-r2"),"3V3","SDA","SCL","RESET","ON","SCK","logo wemosD1","Powered by","WeMos.cc","4R7","100"),
    ...readFrom(photo("d1-r2"),"10V","47","35V"),
    ...readFrom(socket,"port Micro-USB"),
  },
  "m0s-dock": {
    ...readFrom(photo("m0s-dock"),"M0S","BOOT"),
    ...readFrom(noted(photo("m0s-dock-back"),"printed on the back"),"SIPEED","logo sipeed"),
    ...readFrom(noted(photo("m0s-dock"),"laser marked, reads upwards on the board. The middle line with the lot number is not drawn",textIn("bouffalo-bl616","figure 10.1","BL616C50, YYWW-AC",81)),"BL616C50","2251-F2"),
    ...readFrom(socket,"port USB-C"),
  },
  "pico-2": {
    ...readFrom(photo("pico-2"),"USB","LED","BOOTSEL","Pico","2","DEBUG","logo raspberryPi"),
    ...readFrom(noted(photo("pico-2"),"laser marked on the case",textIn("raspberrypi-pico-2-sch","U1","RP2350A0A2",21)),"RP2350A0A2 19"),
    ...readFrom(noted(photo("pico-2"),"laser marked, and faint here: P6B, .00 and 24 can be read. The owner read 096 on a photo of his own on 2026-12-31"),"P6B096.00  24"),
    ...readFrom(noted(photo("pico-2"),"turned on the case, the date code W after it is not drawn",textIn("richtek-rt6150","marking information","03 : Product Code",2)),"03"),
    ...readFrom(noted(photo("pico-2"),"upside down on the board"),"AEL12.0","4821"),
    ...readFrom(socket,"port USB"),
  },
  "pico-2-w": {
    ...readFrom(photo("pico-2-w"),"USB","LED","BOOTSEL","Pico","2","W","DEBUG","FCC:2ABCB-PICO2W","IC:20953-PICO2W"),
    ...readFrom(noted(photo("pico-2-w"),"laser marked on the case"),"RP2350A0A2 25","PAKV44.00  24","VA4mH","JQ02CA"),
    ...readFrom(noted(photo("pico-2-w"),"laser marked on the case",textIn("richtek-rt6154","marking information","0E=: Product Code",2)),"0E=9D","U1Q"),
    ...readFrom(noted(photo("pico-2-w"),"upside down on the board"),"AEL12.0","4621"),
    ...readFrom(socket,"port USB"),
  },
  "arduino-uno": {
    ...readFrom(photo("arduino-uno"),"R3","ARDUINO.CC","DIGITAL - PWM~","POWER","ANALOG IN","GND"),
    ...readFrom(photo("arduino-uno"),"logo arduino","logo unoR3","ICSP","8","47","25V","RESET","RST EN","103","102","220","ATMEGA328P U","L","ON","RX","TX"),
    M7: textIn("arduino-a000066-cad","UNO-TH_Rev3e.sch, part D1",'<part name="D1" library="diode" deviceset="DIODE-" device="SMB" value="M7"/>'),
    ...readFrom(socket,"port USB-B"),
  },
  "arduino-nano": {
    ...readFrom(photo("arduino-nano"),"GND","↓","↑"),
    ...readFrom(photo("arduino-nano"),"M328P","RESET","L","ON","RX","TX"),
    ...readFrom(socket,"port Mini-USB"),
  },
  "weact-blackpill": {
    ...readFrom(photo("weact-blackpill"),"SW"),
    ...readFrom(photo("weact-blackpill"),"KL3","KEY","BOOT0","NRST","25.000","C13","PWR"),
    STM32F401CCU6: weactHeading,
    STM32F401CEU6: weactHeading,
    ...readFrom(noted(photo("weact-blackpill"),"printed there in two lines"),"STM32F411CEU6"),
    ...readFrom(socket,"port USB-C"),
  },
  "stm32f4-discovery": {
    ...readFrom(photo("stm32f4-discovery"),"MB997A","®","www.st.com/stm32f4-discovery","Idd","PWR","SWD","COM","ST-LINK","DISCOVERY"),
    ...readFrom(photo("stm32f4-discovery"),"logo esd","logo st","P1","P2","User","Reset","0","STM32F4","302D","2141","CIRRUS","43L22CNZ","8.000N1L","LD2","LD3","LD4","LD5","LD6","LD7","LD8"),
    ...readFrom(socket,"port CN1 USB","port CN5 OTG"),
  },
  "nucleo-f429zi": {
    ...readFrom(photo("nucleo-f429zi"),"Nucleo","MB1137 Rev B","www.st.com/stm32nucleo","CN7","CN10","CN11","CN12","SDMMC","IO","USART","SAI_A","SAI_B",
      "COMP","I2C","CAN","I2S_A","I2S_B","SPI_B","ADC_IN","QSPI","TIMER","USB_FAULT","VBUS","User USB","USB PWR","User LEDs","Ethernet"),
    ...readFrom(noted(photo("nucleo-f429zi"),"partly covered by the header",printIn("st-um1974","figure 4")),"CN8"),
    ...readFrom(noted(photo("nucleo-f429zi"),"partly covered by the header",printIn("st-um1974","figure 4")),"CN9"),
    ...readFrom(photo("nucleo-f429zi"),"logo esd","logo nucleo","logo stRounded","USER","RESET","0","KMS-1102NL","JP3","E5V","U5V","VIN-5V","LD1","LD2","LD3","LD6","LD7","LD8"),
    STM32F429ZIT6: textIn("st-um1974","","NUCLEO-F429ZI STM32F429ZIT6",7),
    STM32F767ZIT6: textIn("st-um1974","table 1","NUCLEO-F767ZI STM32F767ZIT6",7),
    LAN8742A: textIn("st-mb1137-sch","","LAN8742A-CZ-TR",5),
    ...readFrom(socket,"port CN1 USB","port CN13 OTG"),
  },
  "nucleo-l476rg": {
    ...readFrom(photo("nucleo-f446re"),"STM32F446","RET6U"),
    ...readFrom(photo("nucleo-l476rg"),"Nucleo","MB1136","rev C","www.st.com/stm32nucleo","CN7","CN10","CN11","CN12","GND","USB PWR","COM","E5V","U5V"),
    ...readFrom(noted(photo("nucleo-l476rg"),"partly covered by the header",printIn("st-mb1136-cad","top_silkscreen.gbr")),"CN5","CN6","CN8","CN9"),
    ...readFrom(photo("nucleo-l476rg"),"logo esd","logo nucleo","logo stRounded","USER","RESET","POWER","AIN","PWR","IDD","LD2","LD3","STM32L476","RGT6U","LD50","E106","C106"),
    ...readFrom(photo("nucleo-l476rg"),"0","01A","01B","01D","18B","103","363","472","511"),
    ...readFrom(socket,"port CN1 USB"),
  },
  "olimex-stm32-e407": {
    ...readFrom(e407Silk,"STM32-E407","Rev.F","(C) 2016","https://www.olimex.com","PE","PD","PF","PG","DIGITAL","CON4","CON3","POWER","CON1","ANALOG","CON2","BOOT","B0_1","B0_0","B1_1","B1_0","/","3V_BAT","1","3","5","7","PWR_SEL","PWR_JACK"),
    ...readFrom(e407Silk,"JTAG","UEXT","WKUP","RESET","LED","PWR_LED","3.3V_E","AGND_E","AREF_EN"),
    STM32F407ZGT6: textIn("olimex-e407-um","§1.1","STM32F407ZGT6 Cortex-M4",5),
    LAN8710A: textIn("olimex-e407-sch","part U3","LAN8710A-EZC",1),
    MP1584EN: textIn("mps-mp1584","ordering information","MP1584EN",2),
    ...readFrom(socket,"port USB_OTG1","port USB_OTG2"),
  },
  "olimex-stm32-h405": {
    ...readFrom(olimexCover,"WWW.OLIMEX.COM","STM32-H103","STM32-H405","Rev. C","USB","B0_H","/","B0_L","VR","+","1","2","(C) 2013"),
    ...readFrom(photo("olimex-stm32-h405"),"B1_H","B1_L"),
    ...readFrom(olimexCover,"logo crossedBin","logo esdOutline","logo leadFree","JTAG","BUT","RESET","USBP_E","PWR","STAT","8.000","391","105","333","223"),
    ...readFrom(noted(olimexCover,"the code of R1 is blurred, the schematic gives 15 kΩ",textIn("olimex-h405-sch","resistor R1")),"153"),
    STM32F405RGT6: textIn("olimex-h405-um","","STM32F405RGT6(LQFP64)",26),
    ...readFrom(socket,"port USB"),
  },
  "netduino-plus-2": {
    ...readFrom(photo("netduino-plus-2"),"www.netduino.com","REV.A","MicroSD","7.5-9.0V"),
    ...readFrom(photo("netduino-plus-2"),"logo netduino","logo centrePositive","Digital I/O","Analog In","Power","100R10","MCC","SS15","F","1.0","BTN","Pulse","HX1198NL","269-5G","C25A","FS06","STM32F405","RGT6","ENC28J60","-I/SS","250","PWR","LED","ACT"),
    ...readFrom(noted(photo("netduino-plus-2"),"the last character lies on its side there"),"MAY","TR42","TK5"),
    ...readFrom(socket,"port USB"),
  },
  "open746i-c": {
    ...readFrom(photo("open746i-c-base"),"WaveShare","Open7XXI-C","Cortex-M7","5VDC","5Vin","U5V","5V DC","USART1","PC13","VIN JMP","D13","D10","D8","D6","D4","D2","A1","ADC+DAC",
      "5V","MISO","SSEL","GND","NC","R1","R3","R5","R7","G1","G3","G5","G7","B1","B3","B5","B7","VSYNC"),
    ...readFrom(photo("open746i-c"),"IRQ","MOSI","SCK","PWM","BUSY","R0","R2","R4","R6","G0","G2","G4","G6","B0","B2","B4","B6","DCLK","HSYNC","DE"),
    ...readFrom(photo("open746i-c-base"),"logo wave","logo registered","SPI","USART3","QUADSPI","I2C","I2S","SDMMC","CAN1","CAN2","SAI1","ULPI","ETH","8BIT FMC","DCMI","POWER","AIN","ICSP","LED JMP","KEY JMP","PA9","PA10","PA11","PA12","TXD","RXD","CTS","RTS","PB6","PB7","PH4","PI8","A","B","C","D","CTR","PB8","PB9","PF6","PF7","WAKEUP","RESET"),
    ...readFrom(onOurBase("whole top side under a microscope"),"PG2","PG3","PD4","PD5","PI11","PA0","SPI1","SPI2","I2C1","I2C4","I2S2","I2S3","SAI1_A","SAI1_B","1","2"),
    "3.3V": photo("open746i-c-base"),
    ...readFrom(onOurBase("microscope picture 0000"),"CP2102","472","103","USART1 JMP"),
    ...readFrom(onOurBase("microscope picture 0006"),"PWR","LED1","LED2","LED3","LED4","102"),
    ...readFrom(onOurBase("microscope picture 0012"),"0"),
    ...readFrom(noted(photo("open746i-c-base"),"deliberate difference: the board prints A4 left and A5 right, the drawing follows the schematic",textIn("waveshare-open746i-c-sch","CN3 and JMP5")),"A4","A5"),
    ...readFrom(socket,"port USART1 USB","port USB OTG"),
  },
  "hc-sr04": {
    ...readFrom(photo("adafruit-3942"),"HC-SR04"),
    ...readFrom(photo("hc-sr04"),"T","R"),
  },
  "fc22": readFrom(photo("fc22-top"),"Flying-Fish"),
  "gravity-gas": { ...gravityGasPrint,...readFrom(photo("gravity-sen0132"),"logo dfrobotHead") },
  "gravity-gas-red": { ...gravityGasPrint,...readFrom(photo("gravity-sen0132"),"logo dfrobotHead") },
  "gravity-gas-mq-9b": gravityGasPrint,
  "ks0040": readFrom(photo("ks0040"),"Keyestudio","10393","led1","led2","R1","R2","R3","C1","C2","103","152","5R1"),
  "waveshare-gas": waveshareGasPrint,
  "waveshare-gas-mq-3": waveshareGasPrint,
  "hc-sr04p": {
    ...readFrom(photo("hc-sr04p"),"T","R"),
    ...readFrom(noted(photo("hc-sr04p"),"partly covered: -SR04 is readable, the can hides HC",photo("adafruit-3942")),"HC-SR04"),
  },
  "lcd-1602": {
    ...readFrom(photo("lcd-1602"),"1","16"),
  },
  "led-matrix-8x8": {
    ...readFrom({ ...photo("adafruit-1487"),also: printIn("adafruit-neomatrix-cad","top silkscreen") },
    "Adafruit NeoPixel 8X8","64 RGB LEDs","24 bit Color","Only ONE Pin","bLiNkY bLiNkY bLiNkY bLiNkY bLiNkY"),
  },
  "parallax-ping": {
    ...readFrom(photo("parallax-28015"),"28015","www.parallax.com","REV C","©2011","ACT"),
    ...readFrom(photo("parallax-28015"),"logo parallax","logo ping"),
  },
  "rcwl-1601": {
    ...readFrom(photo("adafruit-4742"),"RCWL-1601"),
    ...readFrom(photo("rcwl-1601"),"T","R","SCL","Rx","Tx","SDA"),
    ...readFrom(photo("adafruit-4742"),"logo rcwl"),
  },
  "us-100": {
    ...readFrom(photo("adafruit-4019-front"),"US-100","T","R"),
    ...readFrom(noted(photo("adafruit-4019-front"),"partly covered: the crystal hides the top edge of all four characters, 0 is read from the numbering R401 and C401",photo("adafruit-4019-parts")),"Y401"),
    ...readFrom(photo("adafruit-4019-front"),"3.200"),
  },
  "usb-i2c-spi-ch341a": {
    ...readFrom(photo("usb-i2c-spi-ch341a"),"UART","I2C/SPI","3V3"),
    ...readFrom(photo("usb-i2c-spi-ch341a"),"WCH","CH341A","AMS1117","3.3","12.000"),
    ...readFrom(socket,"port USB"),
  },
  core746i: {
    ...readFrom(photo("core746i"),"WaveShare","Core7XXI","FLASH","SYSTEM","BOOT CONFIG","USB","5Vin","JTAG/SWD","POWER JMP","OTG JMP","PA9","PE2","PE3","VBUS","PWR","OUT","FLG"),
    ...readFrom(photo("core746i"),"logo wave","logo registered","logo stClosed"),
    ...readFrom(onOurCore("microscope picture 0007"),"3.3V","VBAT","VREF+"),
    ...readFrom(onOurCore("microscope picture 0003"),"102","RESET","VBUS LED"),
    ...readFrom(onOurCore("microscope picture 0013"),"103"),
    ...readFrom(onOurCore("whole top side under a microscope"),"PWR LED"),
    ...readFrom(noted(onOurCore("microscope picture 0004"),"46IGT6 is readable, STM32F7 is worn",textIn("waveshare-core746i-sch","microcontroller",undefined,1)),"STM32F746IGT6"),
  },
  "led-stick-8": {
    ...readFrom(photo("led-stick-8"),"logo adafruit"),
  },
  "lx-lcbst": {
    ...readFrom(photo("lx-lcbst"),"100"),
    TP4056: textIn("labelcom-lx-lcbst","introduction","модуль оснащен микросхемой TP4056 (или ее аналогом"),
    DW03: textIn("labelcom-lx-lcbst","introduction","микросхемой защиты аккумулятора типа DW03 (ближайший аналог – HM5434)"),
    MT3608: textIn("labelcom-lx-lcbst","introduction","микросхемой контроллера повышающего преобразователя типа MT3608"),
    SS34: photo("lx-lcbst-diode"),
    ...readFrom(socket,"port USB-C"),
  },
  "usb-uart-ch340g": {
    CH340G: textIn("evelta-ch340g","","CH340G CH340 3.3V 5V switch",1),
    ...readFrom(printIn("evelta-ch340g","photographs of the module"),"5V","VCC","3V3","12.000"),
    ...readFrom(socket,"port USB"),
  },
  "usb-uart-cp2102": {
    ...readFrom(photo("usb-uart-cp2102"),"SILABS","CP2102","TXD","RXD","POWER"),
    ...readFrom(socket,"port USB"),
  },
  "usb-uart-ft232rl": {
    ...readFrom(photo("usb-uart-ft232rl"),"102"),
    FT232RL: textIn("tronisoft-ft232","product description","FT232RL USB TO TTL 5V 3.3V Download Module for Arduino"),
    FTDI: textIn("ftdi-ft232r-v210","figure 9.1, package marking","FTDI"),
    ...readFrom(socket,"port USB"),
  },
  "keypad-4x4": {
    ...readFrom(photo("keypad-4x4"),"1","2","3","A","4","5","6","B","7","8","9","C","*","0","#","D"),
  },
  "logic-analyser-8ch": {
    ...readFrom(photo("logic-analyser-8ch"),"Logic Analyzer","8CH 24MHz","CH0","CH1","CH2","CH3","CH4","CH5","CH6","CH7","GND"),
    ...readFrom(socket,"port USB-C"),
  },
  "jsn-sr04t": {
    ...readFrom(photo("jsn-sr04t-board"),"logo jsn","RX","TX","JSN-SR04T-2.0"),
  },
}

export const markingWords = (part: Placement, print: object | undefined) => !print || part.kind === "InstrumentCase" ? [] : "first" in print ? [print.first,"second" in print ? print.second : undefined].flatMap(text => typeof text === "string" ? [text] : []) : ["0"]

export const printOf = (layout: BoardLayout, part: Placement, source: ComponentDef) => layout.modelPrint?.[source.id]?.[part.ref] ?? ("print" in part ? part.print : undefined)

export function wordsBesideTheMarking(part: Placement, source: ComponentDef): string[] {
  const own = ["label" in part ? part.label?.text ?? "" : "","legend" in part ? part.legend ?? "" : "",...("channels" in part ? (part.channels ?? []).flat() : []),...("postLabels" in part ? part.postLabels ?? [] : []),
    ...(part.kind === "InstrumentCase" && part.print ? [part.print.first,part.print.second ?? ""] : [])].filter(text => text !== undefined)
  if (part.kind !== "PinHeader") return own
  const header = assemblyHeader(source,part)
  return [...own,part.showName === false ? "" : part.caption ?? header.caption ?? header.name,...header.rowNames ?? [],...header.rows.flat().flatMap(pin => pin.branches ?? [])]
}

const printWords = (prints: readonly BoardPrint[]) => [...boardMarks(prints).flatMap(mark => (mark.texts ?? []).map(({ text }) => text)),
  ...prints.flatMap(print => print.kind === "BoardLogo" ? ["logo "+print.logo] : [])]

export function wordsOnBoards(layouts: Readonly<Record<string,BoardLayout>>) {
  const all = new Map<string,Set<string>>(), besideTheMarkings = new Map<string,Set<string>>()
  const add = (id: string, words: string[], markings: string[] = []) => {
    all.set(id,new Set([...all.get(id) ?? [],...words.filter(Boolean),...markings.filter(Boolean)]))
    besideTheMarkings.set(id,new Set([...besideTheMarkings.get(id) ?? [],...words.filter(Boolean)]))
  }
  for (const [id,layout] of Object.entries(layouts)) {
    const daughter = layout.daughter?.profile.toLowerCase()
    add(id,printWords(layout.print))
    if (daughter) add(daughter,printWords(layout.daughter!.print))
    for (const model of layout.models) {
      const source = sourceFor(model)
      for (const part of layout.parts) add(daughter && part.ref.startsWith("core:") ? daughter : id,wordsBesideTheMarking(part,source),markingWords(part,printOf(layout,part,source)))
      for (const part of source.parts) if (part.type === "usb") add(id,["port "+part.label])
    }
  }
  return { all,besideTheMarkings }
}

function quoteFaults(text: string, { quote }: Cited, besideTheMarking: boolean): string[] {
  return [
    ...quote?.includes(text) ? [] : ["quotes no words of the document that name it"],
    ...besideTheMarking ? ["is proved by the text of a document, but that proves only which chip is fitted: read the print from a photo, a board or a drawing"] : [],
  ]
}

export function evidenceFaults(layouts: Readonly<Record<string,BoardLayout>>, evidence: Evidence = printEvidence): string[] {
  const { all,besideTheMarkings } = wordsOnBoards(layouts)
  return [
    ...[...all].flatMap(([id,texts]) => [...texts].filter(text => !Object.hasOwn(evidence[id] ?? {},text)).map(text => `${id} prints "${text}" without evidence: name the photo or drawing it was read from in print-evidence.ts, or remove it`)),
    ...Object.entries(evidence).flatMap(([id,rows]) => Object.entries(rows).flatMap(([text,source]) => [
      ...all.get(id)?.has(text) ? [] : [`${id} has evidence for "${text}" but does not print it`],
      ...[...faultsOf(source),..."cite" in source && !showsPrint(source) ? quoteFaults(text,source,besideTheMarkings.get(id)?.has(text) ?? false) : []].map(fault => `${id} "${text}" ${fault}`),
    ])),
  ]
}
