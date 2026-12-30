#include "stm32f7xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOBEN | RCC_AHB1ENR_GPIOCEN;
    (void)RCC->AHB1ENR;
    GPIOC->MODER &= ~GPIO_MODER_MODER13;
    GPIOB->MODER |= GPIO_MODER_MODER7_0 | GPIO_MODER_MODER14_0;

    for (;;) {
        if (GPIOC->IDR & GPIO_IDR_ID13)
            GPIOB->BSRR = GPIO_BSRR_BS7 | GPIO_BSRR_BR14;
        else
            GPIOB->BSRR = GPIO_BSRR_BR7 | GPIO_BSRR_BS14;
    }
}
