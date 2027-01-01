#include "stm32l4xx.h"

// PC7 carries D1. Slow blinking: the crystal runs. Fast blinking: it did not start.
static void wait_ms(unsigned ms, unsigned mhz)
{
    SysTick->LOAD = mhz * 1000u - 1u;
    SysTick->VAL = 0;
    SysTick->CTRL = SysTick_CTRL_CLKSOURCE_Msk | SysTick_CTRL_ENABLE_Msk;
    while (ms) {
        if (SysTick->CTRL & SysTick_CTRL_COUNTFLAG_Msk) ms--;
    }
}

int main(void)
{
    RCC->AHB2ENR |= RCC_AHB2ENR_GPIOCEN;
    (void)RCC->AHB2ENR;
    GPIOC->MODER = (GPIOC->MODER & ~(3u << 14)) | (1u << 14);

    RCC->CR |= RCC_CR_HSEON;                 // Ask for the crystal on PH0 and PH1.
    for (unsigned n = 0; n < 100 && !(RCC->CR & RCC_CR_HSERDY); n++) wait_ms(1, 4);

    unsigned mhz = 4, period = 100;          // The chip starts on its own 4 MHz clock.
    if (RCC->CR & RCC_CR_HSERDY) {
        RCC->CFGR = (RCC->CFGR & ~RCC_CFGR_SW) | RCC_CFGR_SW_HSE;
        while ((RCC->CFGR & RCC_CFGR_SWS) != RCC_CFGR_SWS_HSE) {}
        mhz = 8;
        period = 500;
    }
    for (;;) {
        GPIOC->ODR ^= 1u << 7;
        wait_ms(period, mhz);
    }
}
