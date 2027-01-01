import { getDef } from "./registry"
import type { ComponentDef } from "./types"

/**
 * Parts the palette shows as one row: the same kind of thing in several variants (part numbers,
 * revisions, polarities, sizes). A variant is a part of its own, with the id saved projects know it
 * by; the family only gathers them. The inspector offers every variant (`variantChoices`): one with
 * the same pins in the same places swaps in place, wires and all; one with other pins swaps only
 * after a warning, and the part's wires are removed.
 * `tests/looks/catalogue.test.ts` fails when two parts with the same pins are left as two rows.
 *
 * The first variant is the one a click on the row places.
 */
export type Family = {
  id: string
  /** The row's name: what a student calls the part, short enough for a palette row. */
  name: string
  /** [part id, how the variant is told apart]. The label is short: the family's name is shown beside it. */
  variants: readonly (readonly [string, string])[]
  /** What the row says about its variants; by default their labels, or how many there are. */
  hint?: string
}

export const FAMILIES: readonly Family[] = [
  {
    id: "esp-01-modules",
    name: "ESP-01",
    variants: [
      ["esp-01s", "ESP-01S"],
      ["esp-01", "ESP-01"],
    ],
  },
  {
    id: "ultrasonic",
    name: "Ultrasonic sensor",
    variants: [
      ["hc-sr04", "HC-SR04"],
      ["hc-sr04-slow", "HC-SR04 slow"],
      ["hc-sr04p", "HC-SR04P 3 V"],
      ["rcwl-1601", "RCWL-1601"],
      ["parallax-ping", "PING)))"],
      ["us-100", "US-100"],
      ["jsn-sr04t", "JSN-SR04T"],
    ],
    hint: "HC-SR04 · PING · US-100 …",
  },
  {
    id: "gas-sensor",
    name: "Gas sensor (MQ)",
    variants: [
      ["mq-2", "MQ-2"],
      ["mq-2b", "MQ-2B"],
      ["mq-5", "MQ-5"],
      ["mq-5b", "MQ-5B"],
      ["mq-6", "MQ-6"],
      ["mq-4", "MQ-4"],
      ["mq-4b", "MQ-4B"],
      ["mq-8", "MQ-8"],
      ["mq-7", "MQ-7"],
      ["mq-7b", "MQ-7B"],
      ["mq-9", "MQ-9"],
      ["mq-9b", "MQ-9B"],
      ["mq-3", "MQ-3"],
      ["mq-3b", "MQ-3B"],
      ["mq303b", "MQ303B"],
      ["mq316", "MQ316"],
      ["mq135", "MQ135"],
      ["mq136", "MQ136"],
      ["mq137", "MQ137"],
      ["mq138", "MQ138"],
      ["mq131-l", "MQ131-L"],
      ["mq131-h", "MQ131-H"],
    ],
    hint: "MQ-2 · MQ-7 · MQ135 …",
  },
  {
    id: "fc-22",
    name: "FC-22 gas sensor board",
    variants: [
      ["fc22-mq-2", "MQ-2"],
      ["fc22-mq-3", "MQ-3"],
      ["fc22-mq-9", "MQ-9"],
      ["fc22-mq135", "MQ135"],
    ],
  },
  {
    id: "waveshare-gas",
    name: "Waveshare gas sensor board",
    variants: [
      ["waveshare-mq-2", "MQ-2"],
      ["waveshare-mq-3", "MQ-3"],
      ["waveshare-mq-5", "MQ-5"],
      ["waveshare-mq-7", "MQ-7"],
      ["waveshare-mq135", "MQ135"],
    ],
  },
  {
    id: "gravity-gas",
    name: "Gravity gas sensor board",
    variants: [
      ["gravity-mq-2", "MQ-2"],
      ["gravity-mq-3b", "MQ-3B"],
      ["gravity-mq-4", "MQ-4"],
      ["gravity-mq-5", "MQ-5"],
      ["gravity-mq-6", "MQ-6"],
      ["gravity-mq-7b", "MQ-7B"],
      ["gravity-mq-8", "MQ-8"],
      ["gravity-mq-9b", "MQ-9B"],
    ],
  },
  {
    id: "grove-gas",
    name: "Grove gas sensor board",
    variants: [
      ["grove-mq-2", "MQ-2"],
      ["grove-mq-3", "MQ-3"],
      ["grove-mq-5", "MQ-5"],
      ["grove-mq-9b", "MQ-9B"],
    ],
  },
  {
    id: "nucleo-144",
    name: "Nucleo-144",
    variants: [
      ["nucleo-f429zi", "STM32F429ZI"],
      ["nucleo-f767zi", "STM32F767ZI"],
    ],
  },
  {
    id: "nucleo-64",
    name: "Nucleo-64",
    variants: [
      ["nucleo-l476rg", "STM32L476RG"],
      ["nucleo-f446re", "STM32F446RE"],
    ],
  },
  {
    id: "weact-blackpill",
    name: "WeAct Black Pill",
    variants: [
      ["weact-blackpill-f411", "STM32F411CE"],
      ["weact-blackpill-f401ce", "STM32F401CE"],
      ["weact-blackpill-f401cc", "STM32F401CC"],
    ],
    hint: "F411 · F401",
  },
  {
    id: "stm32f4x1-qfn48",
    name: "STM32F401 / F411",
    variants: [
      ["stm32f411ce", "STM32F411CE"],
      ["stm32f401ce", "STM32F401CE"],
      ["stm32f401cc", "STM32F401CC"],
    ],
    hint: "UFQFPN48",
  },
  {
    id: "pic16f62x",
    name: "PIC16F62x / 648A",
    variants: [
      ["pic16f628a", "PIC16F628A"],
      ["pic16f627a", "PIC16F627A"],
      ["pic16f648a", "PIC16F648A"],
      ["pic16lf627a", "PIC16LF627A"],
      ["pic16lf628a", "PIC16LF628A"],
      ["pic16lf648a", "PIC16LF648A"],
      ["pic16f627", "PIC16F627"],
      ["pic16f628", "PIC16F628"],
      ["pic16f627-04", "PIC16F627-04"],
      ["pic16f628-04", "PIC16F628-04"],
      ["pic16lf627", "PIC16LF627"],
      ["pic16lf628", "PIC16LF628"],
    ],
  },
  {
    id: "w25q-flash",
    name: "W25Q flash",
    variants: [
      ["w25q128jv", "W25Q128JV 16 MB"],
      ["w25q64jv", "W25Q64JV 8 MB"],
      ["w25q32jv", "W25Q32JV 4 MB"],
      ["w25q16jv", "W25Q16JV 2 MB"],
    ],
    hint: "2 · 4 · 8 · 16 MB",
  },
  {
    id: "74hc595",
    name: "74HC595",
    variants: [
      ["hc595", "74HC595"],
      ["hct595", "74HCT595"],
    ],
    hint: "HC · HCT",
  },
  {
    id: "74ls-quad-gate",
    name: "74LS quad gate",
    variants: [
      ["74ls00", "74LS00 NAND"],
      ["74ls08", "74LS08 AND"],
      ["74ls32", "74LS32 OR"],
      ["74ls86", "74LS86 XOR"],
    ],
    hint: "NAND · AND · OR · XOR",
  },
  {
    id: "opamp",
    name: "Op amp",
    variants: [
      ["opamp-generic", "Ideal"],
      ["opamp-lm358", "LM358"],
      ["opamp-lm741", "LM741"],
      ["opamp-tl072", "TL072"],
      ["opamp-mcp6002", "MCP6002"],
      ["opamp-lmv358", "LMV358"],
    ],
  },
  {
    id: "buzzer",
    name: "Buzzer",
    variants: [
      ["buzzer-cem-1203-42", "CEM-1203(42)"],
      ["buzzer-at-1224-twt-5v-2", "AT-1224-TWT-5V-2-R"],
      ["buzzer-cmt-0904-83t", "CMT-0904-83T"],
      ["buzzer-tmb12a05", "TMB12A05"],
      ["buzzer-sdc1610m5-01", "SDC1610M5-01"],
      ["buzzer-cmi-9650c-030", "CMI-9650C-030"],
      ["buzzer-pkm13epyh4000-a0", "PKM13EPYH4000-A0"],
      ["buzzer-pkm17epp-2002-b0", "PKM17EPP-2002-B0"],
      ["buzzer-pkb24spch3601-b0", "PKB24SPCH3601-B0"],
    ],
  },
  {
    id: "bjt",
    name: "Transistor (BJT)",
    variants: [
      ["npn", "NPN"],
      ["pnp", "PNP"],
    ],
  },
  {
    id: "seven-segment",
    name: "7-segment display",
    variants: [
      ["seven-segment-cc", "Common cathode"],
      ["seven-segment-ca", "Common anode"],
    ],
    hint: "CC · CA",
  },
  {
    id: "seven-segment-4",
    name: "4-digit 7-segment",
    variants: [
      ["seven-segment-4-cc", "Common cathode"],
      ["seven-segment-4-ca", "Common anode"],
    ],
    hint: "CC · CA",
  },
  {
    id: "oled-i2c",
    name: "OLED I²C (SSD1306)",
    variants: [
      ["oled-ssd1306-i2c", '0.96" 128×64'],
      ["oled-ssd1306-i2c-32", '0.91" 128×32'],
    ],
    hint: '0.96" · 0.91"',
  },
  {
    id: "addressable-led",
    name: "Addressable LED",
    variants: [
      ["ws2812b", "WS2812B"],
      ["ws2812", "WS2812"],
      ["ws2812a", "WS2812A"],
      ["ws2812c", "WS2812C"],
      ["ws2812d", "WS2812D"],
      ["ws2812e", "WS2812E"],
      ["sk6812", "SK6812"],
      ["sk6812rgbw", "SK6812RGBW"],
      ["ws2812-6pin", "WS2812 (6-pin)"],
      ["ws2812s", "WS2812S"],
      ["ws2813", "WS2813"],
      ["ws2813b", "WS2813B"],
      ["ws2813b-rgbw", "WS2813B-RGBW"],
      ["ws2815", "WS2815"],
      ["ws2815b", "WS2815B"],
      ["ws2815b-4pin", "WS2815B (4-pin)"],
      ["ws2816", "WS2816"],
      ["ws2916", "WS2916"],
      ["ws2916a-rgbw", "WS2916A-RGBW"],
    ],
    hint: "WS2812B · SK6812 …",
  },
  {
    id: "led-module",
    name: "LED strip / ring / matrix",
    variants: [
      ["led-stick-8", "Stick ×8"],
      ["led-ring-12", "Ring ×12"],
      ["led-ring-16", "Ring ×16"],
      ["led-ring-24", "Ring ×24"],
      ["led-matrix-8x8", "Matrix 8×8"],
    ],
    hint: "WS2812B",
  },
  {
    id: "led-driver",
    name: "LED driver",
    variants: [
      ["ws2811", "WS2811"],
      ["ws2913", "WS2913"],
      ["ws2818", "WS2818"],
      ["ws2801", "WS2801"],
      ["ws2814", "WS2814"],
      ["ws2814b", "WS2814B"],
      ["ws2805", "WS2805"],
      ["ws2914", "WS2914"],
      ["ws2915", "WS2915"],
    ],
    hint: "WS2811 …",
  },
]

const BY_PART = new Map<string, Family>(FAMILIES.flatMap((f) => f.variants.map(([id]) => [id, f] as const)))

/** The family a part is a variant of, if any. */
export const familyOf = (defId: string): Family | undefined => BY_PART.get(defId)

/** How the variant `defId` is told apart within its family. */
export const variantLabel = (defId: string): string | undefined => BY_PART.get(defId)?.variants.find(([id]) => id === defId)?.[1]

// Pins by where they sit: a variant may be bigger or smaller, a wire stays put if its pin does.
export const pinLayout = (d: ComponentDef) => d.pins.map((p) => `${p.id}@${p.x},${p.y}${p.side}`).sort().join(" ")

export type VariantChoice = { id: string; label: string; rewires: boolean }

export function variantChoices(defId: string): VariantChoice[] {
  const family = familyOf(defId)
  const own = getDef(defId)
  if (!family || !own) return []
  const layout = pinLayout(own)
  return family.variants.flatMap(([id, label]) => {
    const def = getDef(id)
    if (!def) return []
    return [{ id, label, rewires: pinLayout(def) !== layout }]
  })
}

const HINT_BUDGET = 20

/** What a family's row says about its variants. */
export function familyHint(f: Family): string {
  if (f.hint) return f.hint
  const labels = f.variants.map(([, label]) => label).join(" · ")
  return labels.length <= HINT_BUDGET ? labels : `${f.variants.length} variants`
}
