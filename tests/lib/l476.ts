import { STM32L476RG } from "@/mcu/chip"
import { Stm32, type ResetCause } from "@/mcu/stm32f429"

const FLASH_BASE = 0x08000000
const SRAM1_TOP = 0x20018000
const VECTORS = 16 + 82
const CODE = 0x200
const WFI = 0xbf30
const BRANCH_TO_WFI = 0xe7fd
const BX_LR = 0x4770
const ISPR = 0xe000e200
const ICPR = 0xe000e280

function wfiLoop(): ArrayBuffer {
  const image = new DataView(new ArrayBuffer(CODE + 8))
  image.setUint32(0, SRAM1_TOP, true)
  for (let v = 1; v < VECTORS; v++) image.setUint32(4 * v, FLASH_BASE + CODE + (v === 1 ? 1 : 5), true)
  for (const [i, op] of [WFI, BRANCH_TO_WFI, BX_LR, BX_LR].entries()) image.setUint16(CODE + 2 * i, op, true)
  return image.buffer
}

export type L476 = ReturnType<typeof l476>

export function l476() {
  const mcu = new Stm32(STM32L476RG)
  mcu.load(wfiLoop(), "wfi-loop.bin")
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
    pending: (irq: number) => ((read(ISPR + 4 * (irq >>> 5)) >>> (irq & 31)) & 1) === 1,
    clearPending: (irq: number) => write(ICPR + 4 * (irq >>> 5), 1 << (irq & 31)),
    reset: (cause: ResetCause) => mcu.reset(cause),
    reported: () => mcu.unmodelled.summary().map((s) => s.block),
  }
}
