#include "stm32f7xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOCEN | RCC_AHB1ENR_GPIOEEN;
    (void)RCC->AHB1ENR;
    GPIOC->MODER &= ~GPIO_MODER_MODER13;
    GPIOE->MODER |= GPIO_MODER_MODER2_0;

    for (;;) {
        GPIOE->BSRR = (GPIOC->IDR & GPIO_IDR_ID13) ? GPIO_BSRR_BR2 : GPIO_BSRR_BS2;
    }
}
