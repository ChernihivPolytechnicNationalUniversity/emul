#ifdef BUTTON
#include <stdio.h>
#include "board.h"

static volatile uint32_t presses;

void EXTI15_10_IRQHandler(void)
{
  HAL_GPIO_EXTI_IRQHandler(GPIO_PIN_13);
}

void HAL_GPIO_EXTI_Callback(uint16_t pin)
{
  if (pin != GPIO_PIN_13)
    return;
  presses++;
  HAL_GPIO_TogglePin(GPIOA, GPIO_PIN_5);
}

int main(void)
{
  GPIO_InitTypeDef b1 = {0};
  uint32_t shown = 0;

  HAL_Init();
  Clock_80MHz();
  Console_Init();
  LD2_Init();

  __HAL_RCC_GPIOC_CLK_ENABLE();
  b1.Pin = GPIO_PIN_13;
  b1.Mode = GPIO_MODE_IT_FALLING;
  b1.Pull = GPIO_NOPULL;
  HAL_GPIO_Init(GPIOC, &b1);
  HAL_NVIC_SetPriority(EXTI15_10_IRQn, 5, 0);
  HAL_NVIC_EnableIRQ(EXTI15_10_IRQn);

  while (1)
  {
    HAL_PWR_EnterSLEEPMode(PWR_MAINREGULATOR_ON, PWR_SLEEPENTRY_WFI);
    if (shown != presses)
    {
      shown = presses;
      printf("press %lu\r\n", shown);
    }
  }
}
#endif
