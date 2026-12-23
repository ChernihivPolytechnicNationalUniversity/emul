import { olimexStm32H405 } from "@/schematic/components/olimex-stm32-h405"
import { netduinoPlus2 } from "@/schematic/components/netduino-plus-2"
import { open746ic } from "@/schematic/components/open746i-c"
import { cortexDebug, headerExample, oneWire, servoBank, uartBank } from "@/schematic/boards/pin-header-catalogue"

const power = headerExample(open746ic, "CN2")
const ext2 = headerExample(olimexStm32H405, "EXT2")
const jtag = headerExample(olimexStm32H405, "JTAG")
const i2c = headerExample(open746ic, "P4")
const eth = headerExample(open746ic, "P11")
const sai = headerExample(open746ic, "P9")
export const examples = {
  POWER: power, JTAG: jtag, EXT2: ext2, I2C: i2c, ETH: eth, SAI1: sai, SWD: cortexDebug, "1-Wire": oneWire, PWM: servoBank, UART: uartBank,
  "Netduino power": headerExample(netduinoPlus2,"J6"),
  "Netduino analog": headerExample(netduinoPlus2,"J5"),
}

export const headerBanks = Object.keys(examples)

export function headerPreset(example: keyof typeof examples) {
  const header = examples[example]
  const [bracketStart, bracketEnd] = header.span ?? [1, header.rows[0].length]
  const { table } = header
  return {
    bracketStart, bracketEnd,
    labels: table ? "Table" as const : "Inline" as const,
    labelSide: table?.side ?? header.labelSide ?? "Right",
    tableFrame: table?.frame ?? "Outline",
    depths: table?.depths?.join(", ") ?? "",
    captionOffset: header.captionOffset ?? 0,
    sharedPositions: header.rows[0].flatMap((pin,j) =>
      header.layout === "shared" || table?.merge?.some(group => group.includes(pin.id)) ? [j+1] : []).join(", "),
    rowNamesAt: header.rowNamesAt ?? "End",
    rowNames: header.rowNames?.join(", ") ?? "",
    shroud: header.shroud ?? "None" as const,
  }
}
