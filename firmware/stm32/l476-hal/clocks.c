#ifdef CLOCKS
#include <stdio.h>
#include "board.h"

static HAL_StatusTypeDef Start(uint32_t oscillator, uint32_t *ms)
{
  RCC_OscInitTypeDef osc = {0};
  const uint32_t from = HAL_GetTick();

  osc.OscillatorType = oscillator;
  osc.HSEState = RCC_HSE_ON;
  osc.LSEState = RCC_LSE_ON;
  osc.PLL.PLLState = RCC_PLL_NONE;
  const HAL_StatusTypeDef status = HAL_RCC_OscConfig(&osc);
  *ms = HAL_GetTick() - from;
  return status;
}

int main(void)
{
  uint32_t hseMs, lseMs;

  HAL_Init();
  const HAL_StatusTypeDef hse = Start(RCC_OSCILLATORTYPE_HSE, &hseMs);
  const HAL_StatusTypeDef lse = Start(RCC_OSCILLATORTYPE_LSE, &lseMs);
  Clock_80MHz();
  Console_Init();
  printf("HSE status %d after %lu ms\r\n", hse, hseMs);
  printf("LSE status %d after %lu ms\r\n", lse, lseMs);
  printf("SYSCLK %lu HCLK %lu PCLK1 %lu PCLK2 %lu\r\n", HAL_RCC_GetSysClockFreq(), HAL_RCC_GetHCLKFreq(), HAL_RCC_GetPCLK1Freq(), HAL_RCC_GetPCLK2Freq());
  printf("USART2 BRR %lu\r\n", USART2->BRR);
  while (1)
  {
  }
}
#endif
