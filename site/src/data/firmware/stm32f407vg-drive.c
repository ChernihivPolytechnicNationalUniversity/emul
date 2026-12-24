#include "stm32f4xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIODEN;
    (void)RCC->AHB1ENR;

    // PD12 uses bits 25 and 24 of MODER. Select push-pull output.
    GPIOD->OTYPER &= ~(1u << 12);
    GPIOD->MODER = (GPIOD->MODER & ~(3u << 24)) | (1u << 24);
    GPIOD->BSRR = 1u << 12;

    for (;;) {
        __WFI();
    }
}
