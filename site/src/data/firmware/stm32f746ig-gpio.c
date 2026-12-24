#include "stm32f7xx.h"

enum { GREEN = 2 };

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOEEN;
    (void)RCC->AHB1ENR;

    // Each pin has two mode bits. Set PE2 to 01 for a GPIO output.
    GPIOE->MODER = (GPIOE->MODER & ~(3u << (2 * GREEN))) | (1u << (2 * GREEN));
    GPIOE->BSRR = 1u << GREEN;

    for (;;) {
        __WFI();
    }
}
