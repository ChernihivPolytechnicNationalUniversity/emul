#include "stm32f4xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN;
    RCC->APB1ENR |= RCC_APB1ENR_TIM3EN;
    (void)RCC->APB1ENR;

    GPIOB->PUPDR |= 1u << 0;       // Pull PB0 high until SW1 is pressed.

    // PA6 is TIM3 channel 1 (AF2). 1000 steps of 1 us make 1 ms.
    GPIOA->AFR[0] |= 2u << 24;
    GPIOA->MODER |= 2u << 12;
    TIM3->PSC = 15;
    TIM3->ARR = 999;
    TIM3->CCMR1 = (6u << TIM_CCMR1_OC1M_Pos) | TIM_CCMR1_OC1PE;
    TIM3->CCER = TIM_CCER_CC1E;
    TIM3->EGR = TIM_EGR_UG;
    TIM3->CR1 = TIM_CR1_CEN;

    for (;;) {
        unsigned released = GPIOB->IDR & 1u;
        TIM3->CCR1 = released ? 100 : 900;   // 10% or 90%
    }
}
