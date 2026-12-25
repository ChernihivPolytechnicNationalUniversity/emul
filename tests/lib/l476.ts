import { STM32L476RG } from "@/mcu/chip"
import { Stm32, type ResetCause } from "@/mcu/stm32f429"

const FLASH_BASE = 0x08000000
const SRAM1_TOP = 0x20018000
const VECTORS = 16 + 82
const CODE = 0x200
const WFI = 0xbf30
const BRANCH_TO_WFI = 0xe7fd
const BX_LR = 0x4770
const ISER = 0xe000e100
const ISPR = 0xe000e200
const ICPR = 0xe000e280
const SCR = 0xe000ed10
const SLEEPDEEP = 1 << 2
const AHB2ENR = 0x4002104c
const APB2ENR = 0x40021060
const GPIOC_MODER = 0x48000800
const SYSCFG_EXTICR4 = 0x40010014
const EXTI_IMR1 = 0x40010400
const EXTI_FTSR1 = 0x4001040c
const EXTI_PR1 = 0x40010414
const BUTTON_LINE = 13
const BUTTON_IRQ = 40
const UNUSED_IRQ = 0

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
  const set = (addr: number, bits: number) => write(addr, read(addr) | bits)
  const clear = (addr: number, bits: number) => write(addr, read(addr) & ~bits)
  const pad = (name: string, level: boolean) => mcu.setPad({ port: name.charCodeAt(1) - 65, pin: Number(name.slice(2)) }, level)
  const enableIrq = (irq: number) => write(ISER + 4 * (irq >>> 5), 1 << (irq & 31))
  return {
    mcu,
    read,
    write,
    set,
    clear,
    run: (seconds: number) => mcu.run(seconds),
    pad,
    enterDeepSleep: () => {
      set(AHB2ENR, 1 << 2)
      set(APB2ENR, 1)
      clear(GPIOC_MODER, 3 << (2 * BUTTON_LINE))
      set(SYSCFG_EXTICR4, 2 << 4)
      set(EXTI_FTSR1, 1 << BUTTON_LINE)
      set(EXTI_IMR1, 1 << BUTTON_LINE)
      enableIrq(BUTTON_IRQ)
      pad("PC13", true)
      set(SCR, SLEEPDEEP)
      enableIrq(UNUSED_IRQ)
      write(ISPR, 1 << UNUSED_IRQ)
      mcu.run(1e-4)
    },
    wakeByButton: () => {
      clear(SCR, SLEEPDEEP)
      pad("PC13", false)
      mcu.run(1e-4)
      write(EXTI_PR1, 1 << BUTTON_LINE)
    },
    pending: (irq: number) => ((read(ISPR + 4 * (irq >>> 5)) >>> (irq & 31)) & 1) === 1,
    clearPending: (irq: number) => write(ICPR + 4 * (irq >>> 5), 1 << (irq & 31)),
    reset: (cause: ResetCause) => mcu.reset(cause),
    reported: () => mcu.unmodelled.summary().map((s) => s.block),
  }
}
