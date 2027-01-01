import { DOCS } from "../../src/schematic/datasheets/docs"
import type { Cite, DocRecord } from "../../src/schematic/types"

interface Common { note?: string; also?: Source }
export interface Photo extends Common { photo: string; url: string }
export interface OwnBoard extends Common { ownBoard: string; marking: string; checked: string; seen: string }
export interface Cited extends Common { cite: Cite & { doc: string }; shows: "print" | "text"; quote?: string }
export interface Ours { ours: string }
export type Source = Photo | OwnBoard | Cited | Ours

const photographs = {
  "nodemcu-devkit": { photo: "NodeMCU DevKit 1.0 Amica, front", url: "https://einstronic.com/wp-content/uploads/2020/05/NodeMCU-ESP8266-WiFi-Development-Board-Amica-3-1.jpg" },
  "nodemcu-v3": { photo: "LoLin NodeMCU V3, front", url: "https://commons.wikimedia.org/w/index.php?title=Special:Redirect/file/Wemos_LoLin_NodeMCU_V3-2874.jpg&width=1600" },
  "d1-mini": { photo: "LOLIN D1 mini v3.1.0, front", url: "https://www.wemos.cc/en/latest/_static/boards/d1_mini_v3.1.0_1_16x16.jpg" },
  "d1-r1": { photo: "WeMos D1 R1, Ortech, front", url: "https://gh.lnwfile.com/_/gh/_raw/0s/bj/gc.jpg" },
  "d1-r2": { photo: "WeMos D1 R2, KitsGuru, front", url: "https://kitsguru.com/cdn/shop/products/new-wemos-d1-wifi-uno-based-esp8266-nodemcu-compatible-ide-4_2048x.jpg?v=1647927048" },
  "m0s-dock": { photo: "Sipeed M0S Dock, front", url: "https://raw.githubusercontent.com/sipeed/sipeed_wiki/cea4af3f1a56ba371a98295d4c848f46185748cf/docs/hardware/zh/maixzero/m0s/assets/m0s/m0s_dock_top.png" },
  "m0s-dock-back": { photo: "Sipeed M0S Dock, back", url: "https://raw.githubusercontent.com/sipeed/sipeed_wiki/cea4af3f1a56ba371a98295d4c848f46185748cf/docs/hardware/zh/maixzero/m0s/assets/m0s/m0s_dock_bottom.png" },
  "pico-2": { photo: "Raspberry Pi Pico 2, front", url: "https://commons.wikimedia.org/wiki/File:Top_view_of_a_Raspberry_Pi_Pico_2_microcontroller_board.jpg" },
  "pico-2-back": { photo: "Raspberry Pi Pico 2, back", url: "https://commons.wikimedia.org/wiki/File:Bottom_view_of_a_Raspberry_Pi_Pico_2_microcontroller_board.jpg" },
  "pico-2-w": { photo: "Raspberry Pi Pico 2 W, front, figure 1 of the datasheet", url: "https://datasheets.raspberrypi.com/picow/pico-2-w-datasheet.pdf#page=4" },
  "pico-2-w-back": { photo: "Raspberry Pi Pico 2 W, back, figure 1 of the datasheet", url: "https://datasheets.raspberrypi.com/picow/pico-2-w-datasheet.pdf#page=4" },
  "arduino-uno": { photo: "Arduino Uno R3, top, shop photo A000066", url: "https://store.arduino.cc/cdn/shop/files/A000066_03.front.jpg" },
  "arduino-nano": { photo: "Arduino Nano, top, shop photo A000005", url: "https://store.arduino.cc/cdn/shop/files/A000005_03.front.jpg" },
  "weact-blackpill": { photo: "WeAct Black Pill STM32F411CEU6, top", url: "https://cdn.bodanius.com/media/1/b2d165110_stm32f411-inch-blackpill-inch-development_x.jpg" },
  "stm32f4-discovery": { photo: "STM32F4 Discovery MB997A, top", url: "https://www.kartalotomasyon.com.tr/shop/ah/60/myassets/products/951/pr_01_58951.jpg" },
  "nucleo-f429zi": { photo: "Nucleo-F429ZI MB1137 Rev B, top", url: "https://media.rs-online.com/F9173775-01.jpg" },
  "nucleo-f446re": { photo: "Nucleo-F446RE MB1136 rev C, top", url: "https://media.rs-online.com/F9064624-01.jpg" },
  "nucleo-l476rg": { photo: "Nucleo-L476RG MB1136 rev C, top", url: "https://res.cloudinary.com/rsc/image/upload/F8967721-01" },
  "olimex-stm32-h405": { photo: "Olimex STM32-H405 Rev. C, top", url: "https://www.olimex.com/Products/ARM/ST/STM32-H405/images/STM32-H405-3.jpg" },
  "netduino-plus-2": { photo: "Netduino Plus 2 REV.A, top", url: "https://cdn-shop.adafruit.com/original/1104-05.jpg" },
  "open746i-c": { photo: "Waveshare Open746I-C with the Core746I plugged in", url: "https://www.waveshare.com/img/devkit/Open746I-C/Open746I-C-1.jpg" },
  "open746i-c-base": { photo: "Waveshare Open7XXI-C base board, top", url: "https://www.waveshare.com/img/devkit/Open746I-C/Open746I-C-4.jpg" },
  "core746i": { photo: "Waveshare Core746I module, top", url: "https://www.waveshare.com/img/devkit/Core746I/Core746I-1.jpg" },
  "adafruit-3942": { photo: "HC-SR04 sold as Adafruit #3942, front", url: "https://cdn-shop.adafruit.com/original/3942-02.jpg" },
  "adafruit-1487": { photo: "Adafruit NeoMatrix 8×8 #1487", url: "https://cdn-shop.adafruit.com/970x728/1487-04.jpg" },
  "adafruit-4742": { photo: "RCWL-1601 sold as Adafruit #4742", url: "https://cdn-shop.adafruit.com/970x728/4742-03.jpg" },
  "adafruit-4019-front": { photo: "US-100 sold as Adafruit #4019, front", url: "https://cdn-shop.adafruit.com/original/4019-02.jpg" },
  "adafruit-4019-parts": { photo: "US-100 sold as Adafruit #4019, component numbers", url: "https://cdn-shop.adafruit.com/970x728/4019-01.jpg" },
  "parallax-28015": { photo: "Parallax PING))) #28015 REV C", url: "https://sciencepurchase.com/cdn/shop/products/32PX28015_1024x1024@2x.jpg" },
  "jsn-sr04t-board": { photo: "JSN-SR04T-2.0 board", url: "https://wolles-elektronikkiste.de/wp-content/uploads/2019/08/jsn-sr04t__small.jpg" },
  "lx-lcbst-diode": { photo: "LX-LCBST, close view of the diode", url: "https://electro-proto.fr/1892-large_default/module-chargeur-tp4056-usb-c-boost-reglable-28v-lx-lcbst.jpg" },
  "lx-lcbst-back": { photo: "LX-LCBST, back with the names of the pads", url: "https://www.adrirobot.it/wp-content/uploads/2023/06/LX-LCBST-pin-in-out.jpg" },
  "lx-lcbst-back-shop": { photo: "LX-LCBST, back, shop photo", url: "https://electro-proto.fr/1896-large_default/module-chargeur-tp4056-usb-c-boost-reglable-28v-lx-lcbst.jpg" },
  "hc-sr04": { photo: "HC-SR04 sold as Adafruit #3942", url: "https://cdn-shop.adafruit.com/970x728/3942-00.jpg" },
  "hc-sr04p": { photo: "HC-SR04P sold by Aideepen", url: "https://www.aideepen.com/cdn/shop/products/ultrasonic-module-hc-sr04p-distance-measuring-transducer-sensor-for-arduino-aideepen_474_1200x1200.jpg" },
  "keypad-4x4": { photo: "Parallax 4×4 membrane keypad #27899", url: "https://www.parallax.com/cdn/shop/files/f6e37128-27899.png" },
  "ky-040": { photo: "KY-040 sold by Parallax", url: "https://www.parallax.com/cdn/shop/files/23d64422-27810a.jpg" },
  "lcd-1602": { photo: "LCD 16×2 sold as Adafruit #181", url: "https://cdn-shop.adafruit.com/970x728/181-06.jpg" },
  "lcd-1602-i2c": { photo: "LCD 1602 with a PCF8574 backpack, back", url: "https://plastibytes.com/storage/catalogue/lcd1602-i2c/3.webp" },
  "led-ring-12": { photo: "Adafruit NeoPixel Ring 12 #1643", url: "https://cdn-shop.adafruit.com/970x728/1643-00.jpg" },
  "led-ring-16": { photo: "Adafruit NeoPixel Ring 16 #1463", url: "https://cdn-shop.adafruit.com/970x728/1463-00.jpg" },
  "led-ring-24": { photo: "Adafruit NeoPixel Ring 24 #1586", url: "https://cdn-shop.adafruit.com/970x728/1586-00.jpg" },
  "led-stick-8": { photo: "Adafruit NeoPixel Stick 8 #1426", url: "https://cdn-shop.adafruit.com/970x728/1426-05.jpg" },
  "logic-analyser-8ch": { photo: "SparkFun 24 MHz 8-channel logic analyser TOL-18627", url: "https://www.sparkfun.com/media/catalog/product/1/8/18627-USB_Logic_Analyzer_-_24MHz_8-Channel-01.jpg" },
  "lx-lcbst": { photo: "LX-LCBST charger and booster, front", url: "https://electro-proto.fr/1891-large_default/module-chargeur-tp4056-usb-c-boost-reglable-28v-lx-lcbst.jpg" },
  "oled-ssd1306-i2c": { photo: "0.96\" OLED with four pins", url: "https://epartners.co.nz/cdn/shop/files/oled-i2c-128x64-096-inch-display-module-583115.jpg?v=1726482152" },
  "oled-ssd1306-i2c-32": { photo: "EastRising 0.91\" OLED 128×32", url: "https://www.buydisplay.com/media/catalog/product/i/2/i2c_blue_0.91_inch_oled_display_module_128x32_arduino_raspberry_pi.jpg" },
  "oled-ssd1306-spi": { photo: "0.96\" OLED with seven pins", url: "https://www.beemong.com/wp-content/uploads/2026/05/FA21271.jpg" },
  "fc22-top": { photo: "FC-22 with an MQ-2, sensor side", url: "https://einstronic.com/wp-content/uploads/2020/11/MQ-2-Smoke-Gas-Sensor-Module-3.jpg" },
  "waveshare-mq-2": { photo: "Waveshare Gas Sensor with an MQ-2, sensor side", url: "https://www.waveshare.com/media/catalog/product/m/q/mq-2-gas-sensor-3_5.jpg" },
  "gravity-sen0132": { photo: "DFRobot Gas Sensor V2 with an MQ-7B (SEN0132), sensor side", url: "https://dfimg.dfrobot.com/enshop/image/data/SEN0132/SEN0132_TOP_03.jpg" },
  "grove-mq9": { photo: "Seeed Grove Gas Sensor MQ9, sensor side", url: "https://wiki.seeedstudio.com/Grove-Gas_Sensor-MQ9/" },
  "ks0040": { photo: "Keyestudio KS0040, sensor side", url: "https://www.keyestudio.com/u_file/1811/products/15/adb4fe3fec.jpg" },
  "ks0040-pins": { photo: "Keyestudio KS0040, sensor side at an angle, with the pin names in view", url: "https://fluxworkshop.com/products/bdaa100033-mq-2-smoke-sensor-keyestudio-black" },
  "fc22-back": { photo: "FC-22 with an MQ-2, back", url: "https://einstronic.com/wp-content/uploads/2020/11/MQ-2-Smoke-Gas-Sensor-Module-5.jpg" },
  "rcwl-1601": { photo: "RCWL-1601 sold as Adafruit #4007", url: "https://cdn-shop.adafruit.com/970x728/4007-05.jpg" },
  "usb-i2c-spi-ch341a": { photo: "LC Technology CH341A module", url: "https://raw.githubusercontent.com/wiki/hpaluch/hpaluch.github.io/files/ch341-5v-i2c-spi.jpg" },
  "usb-uart-cp2102": { photo: "CP2102 USB-A adapter with six pins", url: "https://calcuttaelectronics.com/wp-content/uploads/2018/09/CP2102-6Pin-001.jpg" },
  "usb-uart-ft232rl": { photo: "FT232RL Mini-USB adapter", url: "https://www.tronisoft.com/store/image/cache/catalog/usbttl/FTDI-usb-ttl-B-500x500.JPG" },
} satisfies Record<string,Photo>

const checked = "2026-12-24"
const documents: Record<string,DocRecord> = {
  "arduino-a000066-cad": { key: "arduino-a000066-cad",kind: "schematic",maker: "Arduino",id: "A000066",title: "Arduino Uno R3 CAD files (UNO-TH_Rev3e.sch, UNO-TH_Rev3e.brd)",rev: "3e",url: "https://docs.arduino.cc/static/6bb7a3ca51ebee82a252f60c0b418787/A000066-cad-files.zip",checked },
  "arduino-a000005-cad": { key: "arduino-a000005-cad",kind: "schematic",maker: "Arduino",id: "A000005",title: "Arduino Nano CAD files (NanoV3.3.brd)",rev: "V3.3",url: "https://docs.arduino.cc/static/e3c4fe1f9bee7ec63df398422b3257f4/A000005-cad-files.zip",checked },
  "adafruit-neomatrix-cad": { key: "adafruit-neomatrix-cad",kind: "schematic",maker: "Adafruit",id: "#1487",title: "Adafruit NeoMatrix 8×8 board files (Adafruit_NeoMatrix_8x8 v2.brd)",rev: "v2",url: "https://github.com/adafruit/Adafruit-NeoPixel-8x8-Matrix",checked },
  "adafruit-neostick-cad": { key: "adafruit-neostick-cad",kind: "schematic",maker: "Adafruit",id: "#1426",title: "Adafruit NeoPixel Stick board files (Adafruit NeoPixel 8 Stick v2.brd)",rev: "v2",url: "https://github.com/adafruit/NeoPixel-Sticks",checked },
  "st-mb1136-cad": { key: "st-mb1136-cad",kind: "schematic",maker: "STMicroelectronics",id: "MB1136C",title: "MB1136 manufacturing files (top_silkscreen.gbr, Pick_Place_for_MB1136.csv)",rev: "package 2.1",url: "https://www.st.com/resource/en/board_manufacturing_specification/mb1136_manufacturing.zip",checked: "2026-12-25" },
  "evelta-ch340g": { key: "evelta-ch340g",kind: "datasheet",maker: "Evelta",id: "083-CH340G-Module",title: "CH340G USB to TTL module sheet with photographs of both sides",url: "https://evelta.com/content/datasheets/083-CH340G-Module.pdf",checked },
  "labelcom-lx-lcbst": { key: "labelcom-lx-lcbst",kind: "productPage",maker: "Labelcom",id: "LX-LCBST",title: "LX-LCBST charger and booster module, part 2 (in Russian)",url: "https://labelcom.ru/design/lx-lcbst-part-2",checked },
  "tronisoft-ft232": { key: "tronisoft-ft232",kind: "productPage",maker: "Tronisoft",id: "FT232RL adapter",title: "FT232 FTDI Adapter USB TO TTL Download Cable",url: "https://www.tronisoft.com/store/FT232-FTDI-Adapter-USB-TO-TTL-Download-Cable",checked },
  "ftdi-ft232r-v210": { key: "ftdi-ft232r-v210",kind: "datasheet",maker: "FTDI",id: "DS_FT232R",title: "FT232R USB UART IC datasheet, as kept by SparkFun",rev: "Version 2.10",url: "https://cdn.sparkfun.com/datasheets/BreakoutBoards/DS_FT232R.pdf",checked },
  "eastrising-oled-091": { key: "eastrising-oled-091",kind: "datasheet",maker: "EastRising",id: "ER-OLEDM0.91-1",title: "ER-OLEDM0.91-1 OLED module datasheet",url: "https://www.buydisplay.com/download/manual/ER-OLEDM0.91-1_Datasheet.pdf",checked },
}

export const photo = (name: keyof typeof photographs): Photo => photographs[name]
export const printIn = (doc: string, at: string, page?: number): Cited => ({ cite: { doc,at,page },shows: "print" })
export const textIn = (doc: string, at: string, quote?: string, page?: number): Cited => ({ cite: { doc,at,page },shows: "text",quote })
export const ours = (reason: string): Ours => ({ ours: reason })
export const noted = <S extends Photo | OwnBoard | Cited>(source: S, note: string, also?: Source): S => ({ ...source,note,also })

const ownOpen746 = (board: string, marking: string, seen: string): OwnBoard => ({ ownBoard: board,marking,checked: "2026-10-12",seen })
export const onOurBase = (seen: string) => ownOpen746("Waveshare Open746I-C, base board","Open7XXI-C",seen)
export const onOurCore = (seen: string) => ownOpen746("Waveshare Open746I-C, Core746I module","Core7XXI",seen)

export const showsPrint = (source: Source) => "photo" in source || "ownBoard" in source || ("cite" in source && source.shows === "print")

const blank = (text: string | undefined) => !text?.trim()
const onOneComputer = /^(?:file:|\/|~|[A-Za-z]:\\|\.{0,2}\/|docs\/)|\.(?:jpe?g|png|webp)$/

export function faultsOf(source: Source): string[] {
  const own = "photo" in source ? [
    ...blank(source.photo) ? ["does not say what the photo shows"] : [],
    ...source.url.startsWith("https://") ? [] : ["gives no https address of the photo: a board on your own table is an ownBoard"],
  ] : "ownBoard" in source ? [
    ...blank(source.ownBoard) ? ["does not name the board"] : [],
    ...blank(source.marking) ? ["does not say what is printed on the board to tell its revision"] : [],
    ...blank(source.seen) ? ["does not say where on the board it was read"] : onOneComputer.test(source.seen) ? ["points at a file that only one computer has"] : [],
    ...Number.isNaN(Date.parse(source.checked)) || !/^\d{4}-\d{2}-\d{2}$/.test(source.checked) ? ["gives no day the board was looked at"] : [],
  ] : "cite" in source ? [
    ...DOCS[source.cite.doc] ?? documents[source.cite.doc] ? [] : [`cites "${source.cite.doc}", which is neither in datasheets/docs.ts nor in sources.ts`],
    ...blank(source.cite.at) && !source.cite.page ? ["names no page, table, figure or part in the document"] : [],
  ] : blank(source.ours) ? ["gives no reason"] : []
  return [...own,..."also" in source && source.also ? faultsOf(source.also) : []]
}

export const ownDocuments: Readonly<Record<string,DocRecord>> = documents
export const ownPhotographs: Readonly<Record<string,Photo>> = photographs
