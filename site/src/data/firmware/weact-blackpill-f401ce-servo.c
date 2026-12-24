#include "stm32f4xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN;
    RCC->APB1ENR |= RCC_APB1ENR_TIM4EN;
    RCC->APB2ENR |= RCC_APB2ENR_ADC1EN;
    (void)RCC->APB2ENR;

    GPIOA->MODER |= 3u << 2;       // A1, ADC1 channel 1
    ADC1->SQR3 = 1;
    ADC1->SMPR2 = 7u << 3;
    ADC1->CR2 = ADC_CR2_ADON;

    GPIOB->AFR[0] |= 2u << 28;
    GPIOB->MODER |= 2u << 14;      // B7, TIM4 channel 2 on AF2
    TIM4->PSC = 15;                // 16 MHz clock, 1 us per tick
    TIM4->ARR = 19999;             // 20 ms per period
    TIM4->CCR2 = 1500;             // Start at the centre.
    TIM4->CCMR1 = (6u << 12) | TIM_CCMR1_OC2PE;
    TIM4->CCER = TIM_CCER_CC2E;
    TIM4->EGR = TIM_EGR_UG;
    TIM4->CR1 = TIM_CR1_CEN;

    SysTick_Config(160000u);       // Sample the knob every 10 ms.
    for (;;) {
        __WFI();
        ADC1->CR2 |= ADC_CR2_SWSTART;
        while (!(ADC1->SR & ADC_SR_EOC)) {}
        unsigned code = ADC1->DR;
        // Map 0 to 4095 into 1000 to 2000 us. Round to a whole tick.
        TIM4->CCR2 = 1000u + (code * 1000u + 2047u) / 4095u;
    }
}
