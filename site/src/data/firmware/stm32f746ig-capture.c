#include "stm32f7xx.h"

enum { GREEN = 2, RED = 10, THRESHOLD_US = 15000 };

void TIM2_IRQHandler(void)
{
    // Each falling edge captures the high interval in microseconds.
    const uint32_t high_us = TIM2->CCR2;
    const uint32_t green = 1u << GREEN;
    const uint32_t red = 1u << RED;
    if (high_us >= THRESHOLD_US) {
        GPIOE->BSRR = green | (red << 16);
    } else {
        GPIOE->BSRR = red | (green << 16);
    }
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOEEN;
    RCC->APB1ENR |= RCC_APB1ENR_TIM2EN;
    (void)RCC->APB1ENR;

    // PE2 and PE10 drive the two indicators.
    const uint32_t outputs = (1u << (2 * GREEN)) | (1u << (2 * RED));
    GPIOE->MODER = (GPIOE->MODER & ~(3u * outputs)) | outputs;

    // PA0 uses alternate function 1, TIM2_CH1.
    GPIOA->AFR[0] = (GPIOA->AFR[0] & ~15u) | 1u;
    GPIOA->MODER = (GPIOA->MODER & ~3u) | 2u;

    // The 16 MHz clock gives one tick per microsecond after division by 16.
    TIM2->PSC = 16 - 1;
    TIM2->ARR = 0xffffffffu;
    TIM2->EGR = TIM_EGR_UG;

    // Route the same signal to both channels. Rising edges restart the
    // counter. Falling edges capture its value and request an interrupt.
    TIM2->CCMR1 = TIM_CCMR1_CC1S_0 | TIM_CCMR1_CC2S_1;
    TIM2->SMCR = TIM_SMCR_TS_2 | TIM_SMCR_TS_0 | TIM_SMCR_SMS_2;
    TIM2->CCER = TIM_CCER_CC1E | TIM_CCER_CC2E | TIM_CCER_CC2P;
    TIM2->SR = 0;
    TIM2->DIER = TIM_DIER_CC2IE;
    NVIC_EnableIRQ(TIM2_IRQn);
    TIM2->CR1 = TIM_CR1_CEN;

    for (;;) {
        __WFI();
    }
}
