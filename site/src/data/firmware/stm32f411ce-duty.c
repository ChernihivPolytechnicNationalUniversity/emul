#include "stm32f4xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN;
    RCC->APB1ENR |= RCC_APB1ENR_TIM3EN;
    (void)RCC->APB1ENR;

    // PA6 and PA7 carry TIM3 channels 1 and 2 (AF2).
    GPIOA->MODER = (GPIOA->MODER & ~(15u << 12)) | (10u << 12);
    GPIOA->AFR[0] |= (2u << 24) | (2u << 28);

    TIM3->PSC = 15;       // 16 MHz divided by 16 gives a 1 MHz counter
    TIM3->ARR = 1999;     // Both outputs repeat every 2000 ticks
    TIM3->CCR1 = 500;     // PA6 high for 25% of each period
    TIM3->CCR2 = 1500;    // PA7 high for 75% of each period
    TIM3->CCMR1 = (6u << 4) | TIM_CCMR1_OC1PE
                | (6u << 12) | TIM_CCMR1_OC2PE;
    TIM3->CCER = TIM_CCER_CC1E | TIM_CCER_CC2E;
    TIM3->EGR = TIM_EGR_UG;
    TIM3->CR1 = TIM_CR1_CEN;

    for (;;) __WFI();
}
