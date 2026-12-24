#include "stm32f4xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIODEN;
    (void)RCC->AHB1ENR;

    // Keep PA9 in input mode. It senses VBUS on the CN5 connector.
    const unsigned green = 1u << 12;
    const unsigned red = 1u << 14;
    GPIOD->MODER |= (1u << 24) | (1u << 28);
    for (;;) {
        unsigned present = GPIOA->IDR & (1u << 9);
        GPIOD->BSRR = present ? green | (red << 16)
                              : red | (green << 16);
    }
}
