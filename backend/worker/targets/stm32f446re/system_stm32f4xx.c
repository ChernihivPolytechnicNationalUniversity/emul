#include "stm32f4xx.h"

uint32_t SystemCoreClock = HSI_VALUE;
const uint8_t AHBPrescTable[16] = {0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 6, 7, 8, 9};
const uint8_t APBPrescTable[8] = {0, 0, 0, 0, 1, 2, 3, 4};

void SystemInit(void)
{
#if __FPU_PRESENT && __FPU_USED
  SCB->CPACR |= (3UL << 20) | (3UL << 22);
  __DSB();
  __ISB();
#endif
}

void SystemCoreClockUpdate(void)
{
  uint32_t cfgr = RCC->CFGR;
  uint32_t source = cfgr & RCC_CFGR_SWS;
  uint32_t hz = source == RCC_CFGR_SWS_HSE ? HSE_VALUE : HSI_VALUE;
  if (source == RCC_CFGR_SWS_PLL || source == RCC_CFGR_SWS_PLLR) {
    uint32_t pll = RCC->PLLCFGR;
    uint32_t input = (pll & RCC_PLLCFGR_PLLSRC_HSE) ? HSE_VALUE : HSI_VALUE;
    uint32_t m = pll & RCC_PLLCFGR_PLLM;
    uint32_t n = (pll & RCC_PLLCFGR_PLLN) >> RCC_PLLCFGR_PLLN_Pos;
    uint32_t p = 2 * (1 + ((pll & RCC_PLLCFGR_PLLP) >> RCC_PLLCFGR_PLLP_Pos));
    uint32_t r = (pll & RCC_PLLCFGR_PLLR) >> RCC_PLLCFGR_PLLR_Pos;
    hz = (uint64_t)input * n / (m * (source == RCC_CFGR_SWS_PLLR ? r : p));
  }
  SystemCoreClock = hz >> AHBPrescTable[(cfgr & RCC_CFGR_HPRE) >> RCC_CFGR_HPRE_Pos];
}
