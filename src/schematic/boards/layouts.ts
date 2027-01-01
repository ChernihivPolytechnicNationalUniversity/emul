import arduinoUno from "./arduino-uno"
import arduinoNano from "./arduino-nano"
import blackPill from "./weact-blackpill"
import discovery from "./stm32f4-discovery"
import nucleo from "./nucleo-f429zi"
import nucleo64 from "./nucleo-l476rg"
import h405 from "./olimex-stm32-h405"
import e407 from "./olimex-stm32-e407"
import netduino from "./netduino-plus-2"
import open746 from "./open746i-c"
import nodemcu from "./nodemcu-devkit"
import nodemcuV3 from "./nodemcu-v3"
import d1Mini from "./d1-mini"
import d1R1 from "./d1-r1"
import d1R2 from "./d1-r2"
import pico2 from "./pico-2"
import pico2W from "./pico-2-w"
import m0sDock from "./m0s-dock"

export const layouts = {
  "arduino-uno": arduinoUno,
  "arduino-nano": arduinoNano,
  "weact-blackpill": blackPill,
  "stm32f4-discovery": discovery,
  "nucleo-f429zi": nucleo,
  "nucleo-l476rg": nucleo64,
  "olimex-stm32-h405": h405,
  "olimex-stm32-e407": e407,
  "netduino-plus-2": netduino,
  "open746i-c": open746,
  "nodemcu-devkit": nodemcu,
  "nodemcu-v3": nodemcuV3,
  "d1-mini": d1Mini,
  "d1-r1": d1R1,
  "d1-r2": d1R2,
  "pico-2": pico2,
  "pico-2-w": pico2W,
  "m0s-dock": m0sDock,
}

export const byModel = new Map(Object.values(layouts).flatMap(layout => layout.models.map(id => [id,layout] as const)))
