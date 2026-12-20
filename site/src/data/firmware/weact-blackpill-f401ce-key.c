#include "stm32f4xx.h"

#define BLUE (1u << 13)  // The on-board LED lights when PC13 sinks current.
#define PRESS_LEVEL 1200u

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOCEN;
    RCC->APB2ENR |= RCC_APB2ENR_ADC1EN;
    (void)RCC->APB2ENR;

    GPIOC->BSRR = BLUE;           // Start with the light off.
    GPIOC->MODER |= 1u << 26;     // C13 output
    GPIOA->MODER |= 3u;           // A0 analog input, external pull-up
    ADC1->SQR3 = 0;               // A0 is ADC1 channel 0.
    ADC1->SMPR2 = 7u;             // 480 sample clocks
    ADC1->CR2 = ADC_CR2_ADON;

    SysTick_Config(16000u);       // Wake every millisecond at 16 MHz.
    for (;;) {
        __WFI();
        ADC1->CR2 |= ADC_CR2_SWSTART;
        while (!(ADC1->SR & ADC_SR_EOC)) {}
        unsigned code = ADC1->DR;
        GPIOC->BSRR = code < PRESS_LEVEL ? (BLUE << 16) : BLUE;
    }
}
