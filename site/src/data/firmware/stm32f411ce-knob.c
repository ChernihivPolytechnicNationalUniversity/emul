#include "stm32f4xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN;
    RCC->APB1ENR |= RCC_APB1ENR_TIM3EN;
    RCC->APB2ENR |= RCC_APB2ENR_ADC1EN;
    (void)RCC->APB2ENR;

    // PA0 is ADC1 input 0. PA6 is TIM3 channel 1 (AF2).
    GPIOA->MODER = (GPIOA->MODER & ~(3u << 12)) | (2u << 12) | 3u;
    GPIOA->AFR[0] |= 2u << 24;

    TIM3->PSC = 0;
    TIM3->ARR = 4095;      // One period spans 4096 timer ticks
    TIM3->CCR1 = 0;
    TIM3->CCMR1 = (6u << 4) | TIM_CCMR1_OC1PE;
    TIM3->CCER = TIM_CCER_CC1E;
    TIM3->EGR = TIM_EGR_UG;
    TIM3->CR1 = TIM_CR1_CEN;

    ADC1->SMPR2 = 7u;      // Long acquisition time on channel 0
    ADC1->SQR3 = 0;
    ADC1->CR2 = ADC_CR2_ADON;
    for (;;) {
        for (volatile unsigned delay = 0; delay < 800; ++delay) {}
        ADC1->CR2 |= ADC_CR2_SWSTART;
        while (!(ADC1->SR & ADC_SR_EOC)) {}
        TIM3->CCR1 = ADC1->DR;   // One tick high per ADC count
    }
}
