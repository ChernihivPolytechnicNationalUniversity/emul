#include "stm32f4xx_hal.h"
#include "stm32f4xx_it.h"

__weak void SysTick_Handler(void)
{
  HAL_IncTick();
  HAL_SYSTICK_IRQHandler();
}
