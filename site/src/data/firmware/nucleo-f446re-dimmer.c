#include "stm32f4xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN;
    RCC->APB1ENR |= RCC_APB1ENR_TIM2EN;
    RCC->APB2ENR |= RCC_APB2ENR_ADC1EN;
    (void)RCC->APB2ENR;

    GPIOA->MODER |= 3u << 0;       // PA0 in analog mode

    // PB10 is TIM2 channel 3 (AF1). 1000 steps of 1 us make 1 ms.
    GPIOB->AFR[1] |= 1u << 8;
    GPIOB->MODER |= 2u << 20;
    TIM2->PSC = 15;
    TIM2->ARR = 999;
    TIM2->CCMR2 = (6u << TIM_CCMR2_OC3M_Pos) | TIM_CCMR2_OC3PE;
    TIM2->CCER = TIM_CCER_CC3E;
    TIM2->EGR = TIM_EGR_UG;
    TIM2->CR1 = TIM_CR1_CEN;

    // One conversion of channel 0, sampled for 84 clock cycles.
    ADC1->SMPR2 = 4u << ADC_SMPR2_SMP0_Pos;
    ADC1->SQR3 = 0;
    ADC1->CR2 = ADC_CR2_ADON;
    for (volatile unsigned i = 0; i < 100; i++) {}   // Let the ADC start.

    for (;;) {
        ADC1->CR2 |= ADC_CR2_SWSTART;
        while (!(ADC1->SR & ADC_SR_EOC)) {}
        unsigned reading = ADC1->DR;         // 0 to 4095.
        TIM2->CCR3 = reading * 1000u / 4095u;
    }
}
