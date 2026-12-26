#include "stm32l4xx.h"

int main(void)
{
    RCC->AHB2ENR |= RCC_AHB2ENR_GPIOAEN;
    (void)RCC->AHB2ENR;
    GPIOA->MODER = (GPIOA->MODER & ~(3u << 10)) | (1u << 10);   // PA5 drives LD2.

    SysTick->LOAD = 3999;         // 1 ms on the 4 MHz reset clock.
    SysTick->VAL = 0;
    SysTick->CTRL = SysTick_CTRL_CLKSOURCE_Msk | SysTick_CTRL_ENABLE_Msk;
    unsigned elapsed = 0;
    for (;;) {
        if (SysTick->CTRL & SysTick_CTRL_COUNTFLAG_Msk) {
            if (++elapsed == 2000) {
                elapsed = 0;
                GPIOA->ODR ^= 1u << 5;
            }
        }
    }
}
