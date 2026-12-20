#include "stm32f4xx.h"

volatile unsigned sample;

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOCEN | RCC_AHB1ENR_GPIODEN;
    RCC->APB2ENR |= RCC_APB2ENR_ADC1EN;
    (void)RCC->APB2ENR;

    GPIOD->MODER |= 0x55u << 24;   // PD12 through PD15, four outputs
    GPIOC->MODER |= 3u << 2;       // PC1, analog input
    ADC1->SMPR1 = 7u << 3;         // Long sample time for input 11
    ADC1->SQR3 = 11u;
    ADC1->CR2 = ADC_CR2_ADON;

    for (;;) {
        for (volatile unsigned delay = 0; delay < 800; ++delay) {}
        ADC1->CR2 |= ADC_CR2_SWSTART;
        while (!(ADC1->SR & ADC_SR_EOC)) {}
        sample = ADC1->DR;

        // The two highest bits select one of four LEDs.
        unsigned quarter = sample >> 10;
        unsigned on = 1u << (12 + quarter);
        unsigned off = (0xFu << 12) & ~on;
        GPIOD->BSRR = on | (off << 16);
    }
}
