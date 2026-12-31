#include "stm32f4xx.h"

void EXTI15_10_IRQHandler(void)
{
    if (EXTI->PR & EXTI_PR_PR13) {
        EXTI->PR = EXTI_PR_PR13;   // Writing a one clears the request.
        GPIOA->ODR ^= 1u << 5;     // Change LD2.
    }
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOCEN;
    RCC->APB2ENR |= RCC_APB2ENR_SYSCFGEN;
    (void)RCC->APB2ENR;

    GPIOA->MODER |= 1u << 10;      // PA5 drives LD2. PC13 is an input after reset.

    // Line 13 listens to port C and reacts to a falling edge.
    SYSCFG->EXTICR[3] |= SYSCFG_EXTICR4_EXTI13_PC;
    EXTI->FTSR |= EXTI_FTSR_TR13;
    EXTI->IMR |= EXTI_IMR_MR13;
    NVIC_EnableIRQ(EXTI15_10_IRQn);

    for (;;) {
        __WFI();                   // Sleep until an interrupt comes.
    }
}
