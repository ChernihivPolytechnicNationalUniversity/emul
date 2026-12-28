/*
 * Olimex STM32-H405: PC11 driven low switches the board's DISC circuit on (Q3 off, Q4 on, R20
 * 1.5 kΩ onto D+), and nothing else — the OTG core is never started. A PC sees a full-speed device
 * connect that then answers nothing (tests/chips/usb-olimex-disc.test.ts).
 */
#include "stm32f4xx_hal.h"

int main(void)
{
  HAL_Init();
  __HAL_RCC_GPIOC_CLK_ENABLE();
  GPIO_InitTypeDef g = {0};
  HAL_GPIO_WritePin(GPIOC, GPIO_PIN_11, GPIO_PIN_RESET);
  g.Pin = GPIO_PIN_11;
  g.Mode = GPIO_MODE_OUTPUT_PP;
  HAL_GPIO_Init(GPIOC, &g);
  for (;;) {}
}
