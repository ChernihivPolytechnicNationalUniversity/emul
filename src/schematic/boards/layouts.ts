import arduinoUno from "./arduino-uno"
import arduinoNano from "./arduino-nano"
import blackPill from "./weact-blackpill"
import discovery from "./stm32f4-discovery"
import nucleo from "./nucleo-f429zi"
import nucleo64 from "./nucleo-l476rg"
import h405 from "./olimex-stm32-h405"
import netduino from "./netduino-plus-2"
import open746 from "./open746i-c"

export const layouts = {
  "arduino-uno": arduinoUno,
  "arduino-nano": arduinoNano,
  "weact-blackpill": blackPill,
  "stm32f4-discovery": discovery,
  "nucleo-f429zi": nucleo,
  "nucleo-l476rg": nucleo64,
  "olimex-stm32-h405": h405,
  "netduino-plus-2": netduino,
  "open746i-c": open746,
}

export const byModel = new Map(Object.values(layouts).flatMap(layout => layout.models.map(id => [id,layout] as const)))
