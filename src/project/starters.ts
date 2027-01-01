import { languagesFor, type Language } from "emul-shared/languages"
import { STM32_TARGETS, isPicTarget, type SourceFile, type Stm32Target, type Target } from "emul-shared/source"
import type { ComponentDef } from "@/schematic/types"
import { template } from "./template"

export type Starter = { id: string; language: Language; name: string; about: string; files: SourceFile[] }
type Program = Pick<Starter, "name" | "about" | "files">

type Pin = `${"A" | "B" | "C" | "D"}${number}`
type Stm32Facts = { part?: string; board: string; led: Pin; button?: { pin: Pin; pressed: "high" | "low"; pullUp?: boolean }; clock?: { hse: number; bypass?: boolean; sysclk: number }; serial?: { usart: number; tx: Pin; rx: Pin } }

const NUCLEO_64 = { led: "A5", button: { pin: "C13", pressed: "low" }, serial: { usart: 2, tx: "A2", rx: "A3" } } as const
const NUCLEO_144 = { led: "B0", button: { pin: "C13", pressed: "high" }, serial: { usart: 3, tx: "D8", rx: "D9" } } as const
const BLACK_PILL = { led: "C13", button: { pin: "A0", pressed: "low", pullUp: true } } as const
const STM32: Record<Stm32Target, Stm32Facts> = {
  stm32f429zi: { part: "nucleo-f429zi", board: "Nucleo-F429ZI", ...NUCLEO_144, clock: { hse: 8, bypass: true, sysclk: 180 } },
  stm32f767zi: { part: "nucleo-f767zi", board: "Nucleo-F767ZI", ...NUCLEO_144 },
  stm32f446re: { part: "nucleo-f446re", board: "Nucleo-F446RE", ...NUCLEO_64, clock: { hse: 8, bypass: true, sysclk: 180 } },
  stm32l476rg: { part: "nucleo-l476rg", board: "Nucleo-L476RG", ...NUCLEO_64 },
  stm32f746ig: { part: "open746i-c", board: "Open746I-C", led: "B6" },
  stm32f407vg: { part: "stm32f4-discovery", board: "STM32F4-Discovery", led: "D12", button: { pin: "A0", pressed: "high" }, clock: { hse: 8, sysclk: 168 } },
  stm32f407zg: { part: "olimex-stm32-e407", board: "Olimex STM32-E407", led: "C13", button: { pin: "A0", pressed: "high" }, clock: { hse: 12, sysclk: 168 } },
  stm32f405rg: { part: "olimex-stm32-h405", board: "Olimex STM32-H405", led: "C12", button: { pin: "A0", pressed: "low" }, clock: { hse: 8, sysclk: 168 } },
  stm32f411ce: { part: "weact-blackpill-f411", board: "Black Pill F411", ...BLACK_PILL, clock: { hse: 25, sysclk: 100 } },
  stm32f401cc: { part: "weact-blackpill-f401cc", board: "Black Pill F401", ...BLACK_PILL, clock: { hse: 25, sysclk: 84 } },
  stm32f401ce: { part: "weact-blackpill-f401ce", board: "Black Pill F401", ...BLACK_PILL, clock: { hse: 25, sysclk: 84 } },
}

const NETDUINO: Stm32Facts = { part: "netduino-plus-2", board: "Netduino Plus 2", led: "A10", clock: { hse: 25, sysclk: 168 } }

function factsOf(target: Stm32Target, part: string | undefined): Stm32Facts {
  const own = STM32[target]
  if (part === undefined || part === own.part) return own
  return part === NETDUINO.part ? NETDUINO : { board: target.toUpperCase(), led: own.led }
}

const TEMPLATE_BLINKS: Partial<Record<Target, string>> = {
  stm32f429zi: "Three LEDs: the loop, SysTick and the button each switch one.",
  stm32f767zi: "The virtual COM port prints each LED name as it lights. Hold B1 to speed up.",
  stm32f407vg: "One of four LEDs is lit at a time, the button turns them around.",
  stm32f746ig: "Two LEDs, switched by the loop and by SysTick.",
}

const isStm32 = (target: Target): target is Stm32Target => (STM32_TARGETS as readonly string[]).includes(target)
const familyOf = (target: Stm32Target) => target.slice(5, 7) as "f4" | "f7" | "l4"
const rust = (content: string): SourceFile[] => [{ path: "src/main.rs", content }]

const blinking = ({ part, board, led, button }: Stm32Facts) => `${board}: ${part ? `the LED on P${led} blinks` : `P${led} goes high and low`}${button ? "; hold the button to blink faster" : ""}`

const HEAD = `#![no_std]
#![no_main]
`

function rustBoard(target: Stm32Target, facts: Stm32Facts, uses: { ports: string[]; delay: boolean }): { imports: string; setup: string } {
  const family = familyOf(target)
  const hal = `stm32${family}xx_hal`
  const lines: string[] = []
  if (uses.delay) lines.push("let cp = cortex_m::Peripherals::take().unwrap();")
  const ports = [...new Set(uses.ports)].sort()
  const split = (port: string, args: string) => `let ${family === "l4" ? "mut " : ""}gpio${port.toLowerCase()} = dp.GPIO${port}.split(${args});`
  if (family === "l4") {
    lines.push(
      "let dp = stm32::Peripherals::take().unwrap();",
      "let mut flash = dp.FLASH.constrain();",
      "let mut rcc = dp.RCC.constrain();",
      "let mut pwr = dp.PWR.constrain(&mut rcc.apb1r1);",
      "let clocks = rcc.cfgr.freeze(&mut flash.acr, &mut pwr);",
      ...ports.map((p) => split(p, "&mut rcc.ahb2")),
    )
    if (uses.delay) lines.push("let mut delay = Delay::new(cp.SYST, clocks);")
  } else if (family === "f7") {
    lines.push("let dp = pac::Peripherals::take().unwrap();", "let clocks = dp.RCC.constrain().cfgr.freeze();", ...ports.map((p) => split(p, "")))
    if (uses.delay) lines.push("let mut delay = cp.SYST.delay(&clocks);")
  } else {
    const { clock } = facts
    const config = clock ? `hse(${clock.hse}.MHz())${clock.bypass ? ".bypass_hse_oscillator()" : ""}.sysclk(${clock.sysclk}.MHz())` : "hsi()"
    lines.push(
      "let dp = pac::Peripherals::take().unwrap();",
      `let mut rcc = dp.RCC.freeze(Config::${config});`,
      ...ports.map((p) => split(p, "&mut rcc")),
    )
    if (uses.delay) lines.push("let mut delay = Timer::syst(cp.SYST, &rcc.clocks).delay();")
  }
  const items = family === "l4" ? [...(uses.delay ? ["delay::Delay"] : []), "prelude::*"] : family === "f7" ? ["pac", "prelude::*"] : ["pac", "prelude::*", "rcc::Config", ...(uses.delay ? ["timer::Timer"] : [])]
  if (family === "l4") items.push("stm32")
  return { imports: `use cortex_m_rt::entry;\nuse panic_halt as _;\nuse ${hal}::{${items.join(", ")}};\n`, setup: lines.map((l) => `    ${l}`).join("\n") }
}

const gpio = (pin: Pin) => `gpio${pin[0]!.toLowerCase()}.p${pin.toLowerCase()}`
const L4_MODES = (pin: Pin) => `&mut gpio${pin[0]!.toLowerCase()}.moder, &mut gpio${pin[0]!.toLowerCase()}`

function rustBlink(target: Stm32Target, facts: Stm32Facts): string {
  const { led, button } = facts
  const l4 = familyOf(target) === "l4"
  const { imports, setup } = rustBoard(target, facts, { ports: [led[0]!, ...(button ? [button.pin[0]!] : [])], delay: true })
  const input = button && (l4 ? `into_floating_input(${L4_MODES(button.pin)}.pupdr)` : button.pullUp ? "into_pull_up_input()" : "into_floating_input()")
  const wait = familyOf(target) === "f4" ? "" : "_u32"
  return `// ${blinking(facts)}.
${HEAD}
${imports}
#[entry]
fn main() -> ! {
${setup}

    let mut led = ${gpio(led)}.into_push_pull_output(${l4 ? `${L4_MODES(led)}.otyper` : ""});
${button ? `    let button = ${gpio(button.pin)}.${input};\n` : ""}
    loop {
        led.toggle();
${button ? `        let pressed = button.is_${button.pressed}();\n        delay.delay_ms(if pressed { 100${wait} } else { 500${wait} });` : `        delay.delay_ms(500${wait});`}
    }
}
`
}

function rustSerial(target: Stm32Target, facts: Stm32Facts): string {
  const { usart, tx, rx } = facts.serial!
  const family = familyOf(target)
  const board = rustBoard(target, facts, { ports: [tx[0]!], delay: false })
  const alternate = (pin: Pin) => `${gpio(pin)}.into_alternate(${L4_MODES(pin)}.otyper, &mut gpio${pin[0]!.toLowerCase()}.${Number(pin.slice(1)) < 8 ? "afrl" : "afrh"})`
  const port = family === "l4"
    ? `    let tx = ${alternate(tx)};
    let rx = ${alternate(rx)};
    let serial = Serial::usart${usart}(dp.USART${usart}, (tx, rx), 115_200.bps(), clocks, &mut rcc.apb1r1);`
    : family === "f7"
    ? `    let pins = (${gpio(tx)}.into_alternate(), ${gpio(rx)}.into_alternate());
    let serial = Serial::new(dp.USART${usart}, pins, &clocks, Default::default());`
    : `    let pins = (${gpio(tx)}, ${gpio(rx)});
    let serial = dp.USART${usart}.serial::<u8>(pins, 115_200.bps(), &mut rcc).unwrap();`
  return `// ${facts.board}: whatever arrives over USB comes back in capitals, 115200 baud.
${HEAD}
use core::fmt::Write;
${board.imports.replace("prelude::*", family === "f4" ? "prelude::*" : "prelude::*, serial::Serial")}
#[entry]
fn main() -> ! {
${board.setup}

${port}
    let (mut tx, mut rx) = serial.split();
    write!(tx, "Type something\\r\\n").ok();

    loop {
        if let Ok(byte) = nb::block!(rx.read()) {
            nb::block!(tx.write(byte.to_ascii_uppercase())).ok();
        }
    }
}
`
}

const rustEmpty = (target: Stm32Target): string => `${HEAD}
use cortex_m_rt::entry;
use panic_halt as _;
use stm32${familyOf(target)}xx_hal as _;

#[entry]
fn main() -> ! {
    loop {}
}
`

const halProject = (target: Stm32Target, main: string, ext: "c" | "cpp" = "c"): SourceFile[] => [
  { path: "Core/Inc/main.h", content: `#ifndef MAIN_H\n#define MAIN_H\n\n#include "stm32${familyOf(target)}xx_hal.h"\n\n#endif /* MAIN_H */\n` },
  { path: `Core/Src/main.${ext}`, content: main },
]

const HAL_EMPTY = `#include "main.h"

int main(void)
{
  HAL_Init();

  while (1)
  {
  }
}
`

function halSerial({ board, serial }: Stm32Facts): string {
  const { usart, tx, rx } = serial!
  const pin = (p: Pin) => `GPIO_PIN_${p.slice(1)}`
  return `/* ${board}: whatever arrives over USB comes back in capitals, 115200 baud. */
#include "main.h"

#include <ctype.h>

int main(void)
{
  HAL_Init();
  __HAL_RCC_GPIO${tx[0]}_CLK_ENABLE();
  __HAL_RCC_USART${usart}_CLK_ENABLE();

  GPIO_InitTypeDef pins = {0};
  pins.Pin = ${pin(tx)} | ${pin(rx)};
  pins.Mode = GPIO_MODE_AF_PP;
  pins.Pull = GPIO_PULLUP;
  pins.Speed = GPIO_SPEED_FREQ_HIGH;
  pins.Alternate = GPIO_AF7_USART${usart};
  HAL_GPIO_Init(GPIO${tx[0]}, &pins);

  UART_HandleTypeDef uart = {0};
  uart.Instance = USART${usart};
  uart.Init.BaudRate = 115200;
  uart.Init.WordLength = UART_WORDLENGTH_8B;
  uart.Init.StopBits = UART_STOPBITS_1;
  uart.Init.Parity = UART_PARITY_NONE;
  uart.Init.Mode = UART_MODE_TX_RX;
  HAL_UART_Init(&uart);

  static const char hello[] = "Type something\\r\\n";
  HAL_UART_Transmit(&uart, (uint8_t *)hello, sizeof hello - 1, HAL_MAX_DELAY);

  while (1)
  {
    uint8_t byte;
    if (HAL_UART_Receive(&uart, &byte, 1, HAL_MAX_DELAY) == HAL_OK)
    {
      byte = (uint8_t)toupper(byte);
      HAL_UART_Transmit(&uart, &byte, 1, HAL_MAX_DELAY);
    }
  }
}
`
}

const SKETCH_SERIAL = (baud: number) => `// Whatever arrives over USB comes back in capitals, ${baud} baud.
void setup() {
  Serial.begin(${baud});
  Serial.println("Type something");
}

void loop() {
  if (Serial.available()) Serial.write(toupper(Serial.read()));
}
`

const SKETCH_EMPTY = `void setup() {
}

void loop() {
}
`

const PICO_WEB = `// A web page on the board switches its LED. Serial Monitor shows the address.
#include <WiFi.h>
#include <WebServer.h>

const char *WIFI_NAME = "emul";

WebServer server(80);

void showPage() {
  String page = "<h1>Pico 2 W</h1><p>The LED is ";
  page += digitalRead(LED_BUILTIN) ? "on" : "off";
  page += "</p><p><a href='/on'>On</a> <a href='/off'>Off</a></p>";
  server.send(200, "text/html", page);
}

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(115200);

  WiFi.begin(WIFI_NAME);
  while (WiFi.status() != WL_CONNECTED) delay(100);

  server.on("/", showPage);
  server.on("/on", []() { digitalWrite(LED_BUILTIN, HIGH); showPage(); });
  server.on("/off", []() { digitalWrite(LED_BUILTIN, LOW); showPage(); });
  server.begin();
  Serial.print("Open http://");
  Serial.println(WiFi.localIP());
}

void loop() {
  server.handleClient();
  delay(1);
}
`

const AVR_BLINK = `/* The L LED on D13 (PB5) blinks: avr-libc, without the Arduino core. */
#include <avr/io.h>
#include <util/delay.h>

int main(void)
{
  DDRB |= _BV(DDB5);

  while (1)
  {
    PINB = _BV(PINB5);
    _delay_ms(500);
  }
}
`

const AVR_EMPTY = `#include <avr/io.h>

int main(void)
{
  while (1)
  {
  }
}
`

const ARDUINO_RUST_BLINK = `// The L LED on D13 blinks.
${HEAD}
use panic_halt as _;

#[arduino_hal::entry]
fn main() -> ! {
    let dp = arduino_hal::Peripherals::take().unwrap();
    let pins = arduino_hal::pins!(dp);
    let mut led = pins.d13.into_output();

    loop {
        led.toggle();
        arduino_hal::delay_ms(500);
    }
}
`

const ARDUINO_RUST_SERIAL = `// Whatever arrives over USB comes back in capitals, 9600 baud.
${HEAD}
use arduino_hal::prelude::*;
use panic_halt as _;

#[arduino_hal::entry]
fn main() -> ! {
    let dp = arduino_hal::Peripherals::take().unwrap();
    let pins = arduino_hal::pins!(dp);
    let mut serial = arduino_hal::default_serial!(dp, pins, 9600);
    ufmt::uwriteln!(&mut serial, "Type something\\r").unwrap_infallible();

    loop {
        let byte = nb::block!(serial.read()).unwrap_infallible();
        serial.write_byte(byte.to_ascii_uppercase());
    }
}
`

const ARDUINO_RUST_EMPTY = `${HEAD}
use panic_halt as _;

#[arduino_hal::entry]
fn main() -> ! {
    loop {}
}
`

const PIC_EMPTY = `#include <pic14regs.h>
#include <stdint.h>

static __code uint16_t __at(_CONFIG) config = _FOSC_INTOSCIO & _WDT_OFF & _PWRTE_ON & _MCLRE_ON & _BOREN_OFF & _LVP_OFF;

void main(void)
{
  CMCON = 0x07; /* comparators off: PORTA digital */

  while (1)
  {
  }
}
`

const PIC_HEAD = `        radix   dec
STATUS  equ     0x03
RP0     equ     5
PORTB   equ     0x06
TRISB   equ     0x06            ; 0x86, in bank 1
CMCON   equ     0x1F

        __config 0x2007, 0x3F30 ; internal 4 MHz oscillator, no watchdog
`

const PIC_ASM_BLINK = `; RB3 toggles every 0.5 s.
${PIC_HEAD}
        cblock  0x20
        outer
        middle
        inner
        endc

        org     0
        movlw   0x07
        movwf   CMCON           ; comparators off
        bsf     STATUS, RP0
        bcf     TRISB, 3        ; RB3 is an output
        bcf     STATUS, RP0
        clrf    PORTB
loop    movlw   0x08
        xorwf   PORTB, f
        call    delay
        goto    loop

delay   movlw   5               ; 5 x 100 ms
        movwf   outer
d1      movlw   100             ; 100 x 1 ms
        movwf   middle
d2      movlw   249             ; 249 x 4 cycles
        movwf   inner
d3      nop
        decfsz  inner, f
        goto    d3
        decfsz  middle, f
        goto    d2
        decfsz  outer, f
        goto    d1
        return
        end
`

const PIC_ASM_EMPTY = `${PIC_HEAD}
        org     0
        movlw   0x07
        movwf   CMCON           ; comparators off
loop    goto    loop
        end
`

const EMPTY = "Only what the program needs to build."
const ECHO = "Send text from the Computer panel and get it back in capitals."

const program = (name: string, about: string, files: SourceFile[]): Program => ({ name, about, files })
const blinks = ({ part, led, button }: Stm32Facts) => `${part ? `The LED on P${led} blinks` : `P${led} goes high and low every 500 ms: put an LED there`}${button ? ", faster while the button is held" : ""}.`

function halBlinkCpp(facts: Stm32Facts): string {
  const { led, button } = facts
  const at = (pin: Pin) => `GPIO${pin[0]}, GPIO_PIN_${pin.slice(1)}`
  const ports = [...new Set([led[0], ...(button ? [button.pin[0]] : [])])].sort()
  return `// ${blinking(facts)}.
#include "main.h"

class Pin {
public:
  Pin(GPIO_TypeDef *port, uint16_t pin, uint32_t mode, uint32_t pull = GPIO_NOPULL) : port(port), pin(pin)
  {
    GPIO_InitTypeDef init = {};
    init.Pin = pin;
    init.Mode = mode;
    init.Pull = pull;
    HAL_GPIO_Init(port, &init);
  }

  void toggle() { HAL_GPIO_TogglePin(port, pin); }
  bool isHigh() const { return HAL_GPIO_ReadPin(port, pin) == GPIO_PIN_SET; }

private:
  GPIO_TypeDef *port;
  uint16_t pin;
};

int main()
{
  HAL_Init();
${ports.map((p) => `  __HAL_RCC_GPIO${p}_CLK_ENABLE();`).join("\n")}

  Pin led(${at(led)}, GPIO_MODE_OUTPUT_PP);
${button ? `  Pin button(${at(button.pin)}, GPIO_MODE_INPUT${button.pullUp ? ", GPIO_PULLUP" : ""});\n` : ""}
  while (true)
  {
    led.toggle();
    HAL_Delay(${button ? `${button.pressed === "low" ? "!" : ""}button.isHigh() ? 100 : 500` : "500"});
  }
}
`
}

function halBlinkC(facts: Stm32Facts): string {
  const [port, pin] = [facts.led[0], `GPIO_PIN_${facts.led.slice(1)}`]
  return `/* ${blinking(facts)}. */
#include "main.h"

int main(void)
{
  HAL_Init();
  __HAL_RCC_GPIO${port}_CLK_ENABLE();

  GPIO_InitTypeDef led = {0};
  led.Pin = ${pin};
  led.Mode = GPIO_MODE_OUTPUT_PP;
  HAL_GPIO_Init(GPIO${port}, &led);

  while (1)
  {
    HAL_GPIO_TogglePin(GPIO${port}, ${pin});
    HAL_Delay(500);
  }
}
`
}

const AVR_BLINK_CPP = `// The L LED on D13 (PB5) blinks: avr-libc, without the Arduino core.
#include <avr/io.h>
#include <util/delay.h>

class Led {
public:
  Led() { DDRB |= _BV(DDB5); }
  void toggle() { PINB = _BV(PINB5); }
};

int main()
{
  Led led;

  while (true)
  {
    led.toggle();
    _delay_ms(500);
  }
}
`

const ARDUINO_BOARDS = ["arduino-uno", "arduino-nano"]

type Place = { target: Target; part?: string; usb: boolean }

const PROGRAMS: Record<Language, (place: Place) => Program[]> = {
  arduino: ({ target, part, usb }) => {
    const esp = target === "esp8266ex"
    const pico = target === "rp2350a"
    const blinks = pico ? "The LED blinks and the serial port counts the seconds." : "D13 blinks and the serial port counts the seconds."
    return [
      program("Blink", esp ? "The LED blinks and a web page switches it." : blinks, template(target)),
      ...(usb ? [program("Serial", ECHO, [{ path: "Serial.ino", content: SKETCH_SERIAL(esp || pico ? 115200 : 9600) }])] : []),
      ...(part === "pico-2-w" ? [program("Web page", "A page the board serves over Wi-Fi switches the LED.", [{ path: "WebPage.ino", content: PICO_WEB }])] : []),
      program("Empty", EMPTY, [{ path: "Sketch.ino", content: SKETCH_EMPTY }]),
    ]
  },
  c: ({ target, part }) => {
    if (isPicTarget(target)) return [program("Blink", "RB3 blinks and the USART counts the seconds.", template(target)), program("Empty", EMPTY, [{ path: "main.c", content: PIC_EMPTY }])]
    if (!isStm32(target)) return [program("Blink", "D13 blinks, on avr-libc alone.", [{ path: "main.c", content: AVR_BLINK }]), program("Empty", EMPTY, [{ path: "main.c", content: AVR_EMPTY }])]
    const facts = factsOf(target, part)
    const own = facts === STM32[target]
    return [
      program("Blink", (own && TEMPLATE_BLINKS[target]) || blinks(facts), own ? template(target) : halProject(target, halBlinkC(facts))),
      ...(facts.serial ? [program("Serial", ECHO, halProject(target, halSerial(facts)))] : []),
      program("Empty", EMPTY, halProject(target, HAL_EMPTY)),
    ]
  },
  cpp: ({ target, part }) => {
    if (!isStm32(target)) return [program("Blink", "D13 blinks, on avr-libc alone.", [{ path: "main.cpp", content: AVR_BLINK_CPP }]), program("Empty", EMPTY, [{ path: "main.cpp", content: AVR_EMPTY }])]
    const facts = factsOf(target, part)
    return [
      program("Blink", blinks(facts), halProject(target, halBlinkCpp(facts), "cpp")),
      ...(facts.serial ? [program("Serial", ECHO, halProject(target, halSerial(facts), "cpp"))] : []),
      program("Empty", EMPTY, halProject(target, HAL_EMPTY, "cpp")),
    ]
  },
  rust: ({ target, part }) => {
    if (!isStm32(target)) {
      if (part !== undefined && !ARDUINO_BOARDS.includes(part)) return []
      return [program("Blink", "D13 blinks.", rust(ARDUINO_RUST_BLINK)), program("Serial", ECHO, rust(ARDUINO_RUST_SERIAL)), program("Empty", EMPTY, rust(ARDUINO_RUST_EMPTY))]
    }
    const facts = factsOf(target, part)
    return [program("Blink", blinks(facts), rust(rustBlink(target, facts))), ...(facts.serial ? [program("Serial", ECHO, rust(rustSerial(target, facts)))] : []), program("Empty", EMPTY, rust(rustEmpty(target)))]
  },
  assembly: () => [program("Blink", "RB3 blinks.", [{ path: "main.asm", content: PIC_ASM_BLINK }]), program("Empty", EMPTY, [{ path: "main.asm", content: PIC_ASM_EMPTY }])],
}

const SHOWN_FIRST: readonly Language[] = ["arduino", "c", "cpp", "rust", "assembly"]
const shownAt = (language: Language) => (SHOWN_FIRST.includes(language) ? SHOWN_FIRST.indexOf(language) : SHOWN_FIRST.length)

export function startersFor(target: Target, def?: Pick<ComponentDef, "id" | "pins" | "parts">): Starter[] {
  const ownUsb = target === "rp2350a" && def?.parts.some((p) => p.type === "usb")
  const place = { target, part: def?.id, usb: !def || ownUsb || def.pins.some((p) => p.hostSerial) }
  return languagesFor(target)
    .sort((a, b) => shownAt(a) - shownAt(b))
    .flatMap((language) => PROGRAMS[language](place).map((p) => ({ ...p, language, id: `${language}/${p.name.toLowerCase()}` })))
}
