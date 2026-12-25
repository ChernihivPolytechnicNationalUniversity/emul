#include "stm32l4xx.h"

static void wait_us(unsigned us)
{
    SysTick->LOAD = 4u * us - 1u;
    SysTick->VAL = 0;
    SysTick->CTRL = SysTick_CTRL_CLKSOURCE_Msk | SysTick_CTRL_ENABLE_Msk;
    while (!(SysTick->CTRL & SysTick_CTRL_COUNTFLAG_Msk)) {}
    SysTick->CTRL = 0;
}

int main(void)
{
    RCC->AHB2ENR |= RCC_AHB2ENR_GPIOAEN | RCC_AHB2ENR_GPIOBEN | RCC_AHB2ENR_ADCEN;
    RCC->APB1ENR1 |= RCC_APB1ENR1_TIM2EN;
    (void)RCC->APB1ENR1;

    // PA0 is analog after reset. ASCR closes its switch to the ADC.
    GPIOA->ASCR |= 1u << 0;

    // PB10 is TIM2 channel 3 (AF1): 4000 steps at 4 MHz make 1 ms.
    GPIOB->AFR[1] = (GPIOB->AFR[1] & ~(15u << 8)) | (1u << 8);
    GPIOB->MODER = (GPIOB->MODER & ~(3u << 20)) | (2u << 20);
    TIM2->ARR = 3999;
    TIM2->CCMR2 = (6u << TIM_CCMR2_OC3M_Pos) | TIM_CCMR2_OC3PE;
    TIM2->CCER = TIM_CCER_CC3E;
    TIM2->EGR = TIM_EGR_UG;
    TIM2->CR1 = TIM_CR1_CEN;

    // Wake ADC1, start its regulator, calibrate and enable it.
    ADC123_COMMON->CCR = 1u << ADC_CCR_CKMODE_Pos;
    ADC1->CR &= ~ADC_CR_DEEPPWD;
    ADC1->CR |= ADC_CR_ADVREGEN;
    wait_us(20);
    ADC1->CR |= ADC_CR_ADCAL;
    while (ADC1->CR & ADC_CR_ADCAL) {}
    wait_us(2);
    ADC1->ISR = ADC_ISR_ADRDY;
    ADC1->CR |= ADC_CR_ADEN;
    while (!(ADC1->ISR & ADC_ISR_ADRDY)) {}

    // Channel 5 is PA0. Sample it for 247.5 clock cycles.
    ADC1->SMPR1 = 6u << ADC_SMPR1_SMP5_Pos;
    ADC1->SQR1 = 5u << ADC_SQR1_SQ1_Pos;

    for (;;) {
        ADC1->CR |= ADC_CR_ADSTART;
        while (!(ADC1->ISR & ADC_ISR_EOC)) {}
        unsigned reading = ADC1->DR;         // 0 to 4095.
        TIM2->CCR3 = reading * 4000u / 4095u;
    }
}
