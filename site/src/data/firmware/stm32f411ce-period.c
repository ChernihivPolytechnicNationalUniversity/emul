#include "stm32f4xx.h"

int main(void)
{
    // Keep the 16 MHz internal clock selected at reset.
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN;
    RCC->APB1ENR |= RCC_APB1ENR_TIM3EN;
    (void)RCC->APB1ENR;

    // Route TIM3 channel 1 to PA6 (alternate function 2).
    GPIOA->MODER = (GPIOA->MODER & ~(3u << 12)) | (2u << 12);
    GPIOA->AFR[0] |= 2u << 24;

    TIM3->PSC = 1599;      // One tick every 100 microseconds
    TIM3->ARR = 399;       // Count from 0 through 399
    TIM3->CCR1 = 200;      // High while the count is below 200
    TIM3->CCMR1 = (6u << 4) | TIM_CCMR1_OC1PE;  // PWM mode 1
    TIM3->CCER = TIM_CCER_CC1E;
    TIM3->EGR = TIM_EGR_UG;  // Load prescaler and compare value
    TIM3->CR1 = TIM_CR1_CEN;

    for (;;) __WFI();
}
