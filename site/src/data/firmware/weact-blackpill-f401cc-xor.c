#include "stm32f4xx.h"

#define LAMP (1u << 12)             // B12

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN;
    (void)RCC->AHB1ENR;
    // A6 and A2 are inputs with pull-ups.
    GPIOA->MODER &= ~((3u << 12) | (3u << 4));
    GPIOA->PUPDR = (GPIOA->PUPDR & ~((3u << 12) | (3u << 4)))
                   | (1u << 12) | (1u << 4);
    GPIOB->MODER |= 1u << 24;

    SysTick_Config(16000u);        // One sample per millisecond
    for (;;) {
        __WFI();
        uint32_t pins = GPIOA->IDR;
        unsigned sw1 = !(pins & (1u << 6));
        unsigned sw2 = !(pins & (1u << 2));
        GPIOB->BSRR = (sw1 ^ sw2) ? LAMP : (LAMP << 16);
    }
}
