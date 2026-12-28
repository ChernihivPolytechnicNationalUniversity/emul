#include "stm32f4xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOCEN | RCC_AHB1ENR_GPIOEEN;
    RCC->APB2ENR |= RCC_APB2ENR_ADC1EN | RCC_APB2ENR_TIM9EN;
    (void)RCC->APB2ENR;

    GPIOC->MODER |= 3u << 0;                    // PC0 (A0): analog
    GPIOE->AFR[0] |= 3u << (5 * 4);             // PE5 (D4): TIM9_CH1
    GPIOE->MODER |= 2u << (5 * 2);

    TIM9->PSC = 15;                             // 16 MHz / 16 = 1 MHz
    TIM9->ARR = 1023;
    TIM9->CCMR1 = (6u << 4) | TIM_CCMR1_OC1PE;  // PWM mode 1
    TIM9->CCER = TIM_CCER_CC1E;
    TIM9->CR1 = TIM_CR1_CEN;

    ADC1->SMPR1 = 7u << 0;                      // Channel 10: 480 cycles
    ADC1->SQR3 = 10;
    ADC1->CR2 = ADC_CR2_ADON;
    for (volatile int wait = 0; wait < 100; wait++) {}

    for (;;) {
        ADC1->CR2 |= ADC_CR2_SWSTART;
        while (!(ADC1->SR & ADC_SR_EOC)) {}
        TIM9->CCR1 = ADC1->DR >> 2;             // 12 bits down to 10
    }
}
