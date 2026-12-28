import type { ChipProfile } from "@/mcu/chip"
import { Stm32 } from "@/mcu/stm32f429"

const FLASH_BASE = 0x08000000
const VECTORS = 16 + 110
const CODE = 0x200
const WFI = 0xbf30
const NOP = 0xbf00
const BRANCH_BACK = 0xe7fd
const BX_LR = 0x4770
const ISER = 0xe000e100
const ISPR = 0xe000e200
const ICPR = 0xe000e280

function idleLoop(stackTop: number, idle: number): ArrayBuffer {
  const image = new DataView(new ArrayBuffer(CODE + 8))
  image.setUint32(0, stackTop, true)
  for (let v = 1; v < VECTORS; v++) image.setUint32(4 * v, FLASH_BASE + CODE + (v === 1 ? 1 : 5), true)
  for (const [i, word] of [idle, BRANCH_BACK, BX_LR, BX_LR].entries()) image.setUint16(CODE + 2 * i, word, true)
  return image.buffer
}

export type BareStm32 = ReturnType<typeof bareStm32>

/** A chip looping on WFI, or on NOP when `busy`, from the top of its own SRAM. */
export function bareStm32(chip: ChipProfile, { busy = false } = {}) {
  const mcu = new Stm32(chip)
  const ram = chip.memory.find((m) => m.kind === "ram" && m.base === 0x20000000)!
  mcu.load(idleLoop(ram.base + ram.size, busy ? NOP : WFI), busy ? "nop-loop.bin" : "wfi-loop.bin")
  mcu.run(1e-5)
  const read = (addr: number) => mcu.bus.read(addr, 4) >>> 0
  const write = (addr: number, value: number) => mcu.bus.write(addr, value >>> 0, 4)
  return {
    mcu,
    read,
    write,
    set: (addr: number, bits: number) => write(addr, read(addr) | bits),
    clear: (addr: number, bits: number) => write(addr, read(addr) & ~bits),
    run: (seconds: number) => mcu.run(seconds),
    pad: (name: string, level: boolean) => mcu.setPad({ port: name.charCodeAt(1) - 65, pin: Number(name.slice(2)) }, level),
    enableIrq: (irq: number) => write(ISER + 4 * (irq >>> 5), 1 << (irq & 31)),
    pend: (irq: number) => write(ISPR + 4 * (irq >>> 5), 1 << (irq & 31)),
    pending: (irq: number) => ((read(ISPR + 4 * (irq >>> 5)) >>> (irq & 31)) & 1) === 1,
    clearPending: (irq: number) => write(ICPR + 4 * (irq >>> 5), 1 << (irq & 31)),
    reset: (cause: Parameters<Stm32["reset"]>[0]) => mcu.reset(cause),
    reported: () => mcu.unmodelled.summary().map((s) => s.block),
  }
}
