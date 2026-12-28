#include "stm32f4xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOFEN | RCC_AHB1ENR_GPIOGEN;
    (void)RCC->AHB1ENR;

    GPIOF->PUPDR |= 1u << (0 * 2);      // PF0: input with pull-up
    GPIOG->MODER |= 1u << (13 * 2);     // PG13: output
    SysTick->LOAD = 16000 - 1;          // 1 ms at 16 MHz
    SysTick->CTRL = SysTick_CTRL_CLKSOURCE_Msk | SysTick_CTRL_ENABLE_Msk;

    unsigned down = 0, changed = 0;
    for (;;) {
        while (!(SysTick->CTRL & SysTick_CTRL_COUNTFLAG_Msk)) {}
        unsigned sample = !(GPIOF->IDR & 1u);
        if (sample == down) {
            changed = 0;
        } else if (++changed == 10) {   // Ten equal samples in a row
            changed = 0;
            down = sample;
            if (down) GPIOG->ODR ^= 1u << 13;
        }
    }
}
