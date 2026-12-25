import { STM32L476RG } from "@/mcu/chip"
import { bareStm32 } from "./bare-stm32"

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

export type L476 = ReturnType<typeof l476>

export function l476() {
  const core = bareStm32(STM32L476RG)
  const { set, clear, write, pad, run, enableIrq, pend } = core
  const executeWfiAgain = () => {
    enableIrq(UNUSED_IRQ)
    pend(UNUSED_IRQ)
    run(1e-4)
  }
  return {
    ...core,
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
      executeWfiAgain()
    },
    wakeByButton: () => {
      clear(SCR, SLEEPDEEP)
      pad("PC13", false)
      run(1e-4)
      write(EXTI_PR1, 1 << BUTTON_LINE)
    },
  }
}
