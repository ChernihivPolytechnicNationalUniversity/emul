import { assert } from "vitest"
import type { ChipProfile } from "@/mcu/chip"
import { Stm32 } from "@/mcu/stm32f429"
import { buffer, example } from "./firmware"

/** An image of firmware/examples on a bare chip, run for `seconds`, its variables read by name. */
export function exampleOnChip(chip: ChipProfile, elf: string, { seconds = 0, jit = true } = {}) {
  const mcu = new Stm32(chip)
  mcu.cpu.jit = jit
  mcu.load(buffer(example(elf)), elf)
  if (seconds) mcu.run(seconds)
  const address = (name: string) => {
    const symbol = mcu.firmware!.symbols.find((s) => s.name === name)
    assert(symbol, `${elf} has ${name}`)
    return symbol.value
  }
  return { mcu, address, word: (name: string, index = 0) => mcu.bus.peek(address(name) + 4 * index, 4)! >>> 0 }
}
