#include "stm32f4xx.h"

#define A0_PIN (1u << 0)   // PC0
#define BUTTON (1u << 11)  // PB11

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN
                  | RCC_AHB1ENR_GPIOCEN;
    (void)RCC->AHB1ENR;
    GPIOA->MODER |= 1u << 20; // PA10 low, blue LED off
    GPIOC->MODER |= 1u;       // A0 as a push-pull digital output
    GPIOB->BSRR = 1u << 2;
    GPIOB->MODER |= 1u << 4;  // PB2 high supplies the 3V3 header

    SysTick_Config(16000);
    for (;;) {
        if (GPIOB->IDR & BUTTON)
            GPIOC->BSRR = A0_PIN;       // Source current to the green LED
        else
            GPIOC->BSRR = A0_PIN << 16; // Sink current from the red LED
        __WFI();
    }
}
