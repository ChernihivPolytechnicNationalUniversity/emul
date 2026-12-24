#include "stm32f4xx.h"

#define BLUE (1u << 13)

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOCEN;
    RCC->APB1ENR |= RCC_APB1ENR_TIM3EN;
    RCC->APB2ENR |= RCC_APB2ENR_ADC1EN;
    (void)RCC->APB2ENR;

    GPIOA->PUPDR |= 1u;        // A0 input with pull-up for KEY
    GPIOA->MODER |= 3u << 2;   // A1 reads the filter output
    GPIOC->BSRR = BLUE;
    GPIOC->MODER |= 1u << 26;  // C13 indicates a voltage above half scale

    GPIOA->AFR[0] |= 2u << 24;
    GPIOA->MODER |= 2u << 12;  // A6, TIM3 channel 1 on AF2
    TIM3->PSC = 15;            // 16 MHz clock, 1 us per tick
    TIM3->ARR = 999;           // 1000 us per period
    TIM3->CCR1 = 250;
    TIM3->CCMR1 = (6u << 4) | TIM_CCMR1_OC1PE;
    TIM3->CCER = TIM_CCER_CC1E;
    TIM3->EGR = TIM_EGR_UG;
    TIM3->CR1 = TIM_CR1_CEN;

    ADC1->SQR3 = 1;
    ADC1->SMPR2 = 7u << 3;
    ADC1->CR2 = ADC_CR2_ADON;
    SysTick_Config(16000u);
    for (;;) {
        __WFI();
        TIM3->CCR1 = (GPIOA->IDR & 1u) ? 250u : 750u;
        ADC1->CR2 |= ADC_CR2_SWSTART;
        while (!(ADC1->SR & ADC_SR_EOC)) {}
        unsigned measured = ADC1->DR;
        GPIOC->BSRR = measured >= 2048u ? (BLUE << 16) : BLUE;
    }
}
