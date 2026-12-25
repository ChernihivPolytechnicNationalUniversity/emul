#include "stm32f4xx.h"

#define HEADERS (1u << 2)  // PB2, active high
#define BUTTON  (1u << 11) // PB11, active high

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN;
    (void)RCC->AHB1ENR;
    GPIOA->MODER |= 1u << 20; // PA10 low, leave only PWR lit
    GPIOB->MODER |= 1u << 4;  // PB2 output, PB11 stays an input

    SysTick_Config(16000);   // Wake every millisecond at 16 MHz
    for (;;) {
        if (GPIOB->IDR & BUTTON)
            GPIOB->BSRR = HEADERS << 16; // Disconnect both rails
        else
            GPIOB->BSRR = HEADERS;       // Connect both rails
        __WFI();
    }
}
