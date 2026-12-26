import ks0040 from "./modules/ks0040"
import lcd1602 from "./modules/lcd-1602"
import lcd1602I2c from "./modules/lcd-1602-i2c"
import oledI2c from "./modules/oled-ssd1306-i2c"
import oledI2c32 from "./modules/oled-ssd1306-i2c-32"
import oledSpi from "./modules/oled-ssd1306-spi"
import fc22 from "./modules/fc22"
import fc22Mq3 from "./modules/fc22-mq-3"
import fc22Mq9 from "./modules/fc22-mq-9"
import gravityGas from "./modules/gravity-gas"
import gravityGasMq9b from "./modules/gravity-gas-mq-9b"
import gravityGasRed from "./modules/gravity-gas-red"
import groveGas from "./modules/grove-gas"
import groveGasRed from "./modules/grove-gas-red"
import hcSr04 from "./modules/hc-sr04"
import hcSr04p from "./modules/hc-sr04p"
import jsnSr04t from "./modules/jsn-sr04t"
import keypad4x4 from "./modules/keypad-4x4"
import ky040 from "./modules/ky-040"
import lcd7f from "./modules/lcd7-f"
import ledMatrix from "./modules/led-matrix-8x8"
import ledRing12 from "./modules/led-ring-12"
import ledRing16 from "./modules/led-ring-16"
import ledRing24 from "./modules/led-ring-24"
import ledStick from "./modules/led-stick-8"
import logicAnalyser from "./modules/logic-analyser-8ch"
import lxLcbst from "./modules/lx-lcbst"
import parallaxPing from "./modules/parallax-ping"
import rcwl1601 from "./modules/rcwl-1601"
import us100 from "./modules/us-100"
import ch341a from "./modules/usb-i2c-spi-ch341a"
import ch340g from "./modules/usb-uart-ch340g"
import cp2102 from "./modules/usb-uart-cp2102"
import ft232rl from "./modules/usb-uart-ft232rl"
import waveshareGas from "./modules/waveshare-gas"
import waveshareGasMq3 from "./modules/waveshare-gas-mq-3"

export const moduleLayouts = {
  "fc22": fc22,
  "fc22-mq-3": fc22Mq3,
  "fc22-mq-9": fc22Mq9,
  "gravity-gas": gravityGas,
  "gravity-gas-mq-9b": gravityGasMq9b,
  "gravity-gas-red": gravityGasRed,
  "grove-gas": groveGas,
  "grove-gas-red": groveGasRed,
  "ks0040": ks0040,
  "hc-sr04": hcSr04,
  "hc-sr04p": hcSr04p,
  "lcd-1602": lcd1602,
  "lcd-1602-i2c": lcd1602I2c,
  "oled-ssd1306-i2c": oledI2c,
  "oled-ssd1306-i2c-32": oledI2c32,
  "oled-ssd1306-spi": oledSpi,
  "jsn-sr04t": jsnSr04t,
  "keypad-4x4": keypad4x4,
  "logic-analyser-8ch": logicAnalyser,
  "ky-040": ky040,
  "lcd7-f": lcd7f,
  "led-matrix-8x8": ledMatrix,
  "led-ring-12": ledRing12,
  "led-ring-16": ledRing16,
  "led-ring-24": ledRing24,
  "led-stick-8": ledStick,
  "lx-lcbst": lxLcbst,
  "parallax-ping": parallaxPing,
  "rcwl-1601": rcwl1601,
  "us-100": us100,
  "usb-i2c-spi-ch341a": ch341a,
  "usb-uart-ch340g": ch340g,
  "usb-uart-cp2102": cp2102,
  "usb-uart-ft232rl": ft232rl,
  "waveshare-gas": waveshareGas,
  "waveshare-gas-mq-3": waveshareGasMq3,
}
