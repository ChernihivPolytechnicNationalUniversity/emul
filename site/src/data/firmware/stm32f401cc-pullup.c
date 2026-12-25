#include "stm32f4xx.h"

#define BUTTON (1u << 0)  // PA0, shorted to ground while pressed
#define GREEN  (1u << 6)  // PB6
#define RED    (1u << 10) // PB10

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN;
    (void)RCC->AHB1ENR;

    GPIOA->MODER &= ~3u;                         // PA0 input
    GPIOA->PUPDR = (GPIOA->PUPDR & ~3u) | 1u;    // weak pull-up
    GPIOB->MODER |= (1u << (2u * 6)) | (1u << (2u * 10));

    // SysTick wakes the core once per millisecond on the 16 MHz HSI.
    SysTick_Config(16000u);
    for (;;) {
        __WFI();
        // A single write turns one LED on and the other off.
        if ((GPIOA->IDR & BUTTON) == 0u)
            GPIOB->BSRR = RED | (GREEN << 16);
        else
            GPIOB->BSRR = GREEN | (RED << 16);
    }
}
