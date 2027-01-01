export const placedParts: readonly string[] = Object.freeze([
  "nodemcu-devkit","nodemcu-v3","d1-mini","d1-r1","d1-r2","pico-2","pico-2-w","m0s-dock",
  "open746i-c","nucleo-f429zi","nucleo-f767zi","nucleo-l476rg","nucleo-f446re","stm32f4-discovery","olimex-stm32-h405","olimex-stm32-e407","netduino-plus-2","weact-blackpill-f411","weact-blackpill-f401ce",
  "weact-blackpill-f401cc","arduino-uno","arduino-nano","lcd7-f","led-stick-8","led-ring-12","led-ring-16","led-ring-24","led-matrix-8x8","lx-lcbst",
  "usb-uart-ch340g","usb-uart-cp2102","usb-uart-ft232rl","logic-analyser-8ch","usb-i2c-spi-ch341a","hc-sr04","hc-sr04-slow","hc-sr04p","rcwl-1601",
  "parallax-ping","us-100","jsn-sr04t","keypad-4x4","ky-040","lcd-1602","lcd-1602-i2c","oled-ssd1306-i2c","oled-ssd1306-i2c-32","oled-ssd1306-spi",
  "mq-2","mq-2b","mq-5","mq-5b","mq-6","mq-4","mq-4b","mq-8","mq-7","mq-7b","mq-9","mq-9b",
  "mq-3","mq-3b","mq303b","mq316","mq135","mq136","mq137","mq138","mq131-l","mq131-h",
  "fc22-mq-2","fc22-mq-3","fc22-mq-9","fc22-mq135",
  "waveshare-mq-2","waveshare-mq-3","waveshare-mq-5","waveshare-mq-7","waveshare-mq135",
  "gravity-mq-2","gravity-mq-3b","gravity-mq-4","gravity-mq-5","gravity-mq-6","gravity-mq-7b","gravity-mq-8","gravity-mq-9b",
  "grove-mq-2","grove-mq-3","grove-mq-5","grove-mq-9b","ks0040",
])

export const drawnByHand: readonly string[] = Object.freeze([
  "rp2350a","rp2354a","bl616","m0s","esp-12e","esp-01","esp-01s",
  "stm32f746ig","stm32f767zi","stm32f429zi","stm32f446re","stm32f407vg","stm32f407zg","stm32f405rg","stm32f411ce","stm32f401ce","stm32f401cc","stm32l476rg","atmega328p","atmega328p-au","pic16f627",
  "pic16f627-04","pic16f628","pic16f628-04","pic16lf627","pic16lf628","pic16f627a","pic16f628a","pic16f648a","pic16lf627a","pic16lf628a",
  "pic16lf648a","crystal","resonator","oscillator","eeprom-24c","w25q128jv","w25q64jv","w25q32jv","w25q16jv","rm2","hc595","hct595",
  "74ls00","74ls04","74ls08","74ls32","74ls47","74ls74","74ls76","74ls86","74ls90","74ls93","ne555","opamp-generic","opamp-lm358","opamp-lm741","opamp-tl072",
  "opamp-mcp6002","opamp-lmv358","buzzer-cem-1203-42","buzzer-at-1224-twt-5v-2","buzzer-cmt-0904-83t","buzzer-tmb12a05","buzzer-sdc1610m5-01",
  "buzzer-cmi-9650c-030","buzzer-pkm13epyh4000-a0","buzzer-pkm17epp-2002-b0","buzzer-pkb24spch3601-b0","ws2812b","ws2812","ws2812-6pin","ws2812s",
  "ws2812a","ws2812c","ws2812d","ws2812e","sk6812","sk6812rgbw","ws2813","ws2813b","ws2813b-rgbw","ws2815","ws2815b","ws2815b-4pin","ws2816","ws2916",
  "ws2916a-rgbw","ws2811","ws2913","ws2818","ws2814","ws2814b","ws2805","ws2914","ws2915","ws2801","tp4056","dw03","mt3608","ncp1117","lp2985",
  "voltmeter","ammeter","ds18b20","resistor","potentiometer","capacitor","capacitor-polarized","inductor","diode","zener","led","npn","pnp","nmos",
  "pmos","pushbutton","switch","battery","dc-source","ac-source","pulse-source","transformer","ground","supply","logic-state","serial-terminal",
  "polyfuse","rgb-led","seven-segment-ca","seven-segment-cc","seven-segment-4-ca","seven-segment-4-cc","encoder-ec11","servo-sg90","junction",
])

const placed = new Set(placedParts)
const byHand = new Set(drawnByHand)

export const comesFromLayout = (id: string) => placed.has(id)
export const mayBeDrawnByHand = (id: string) => byHand.has(id)
