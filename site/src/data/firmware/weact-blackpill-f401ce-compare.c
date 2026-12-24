#include "stm32f4xx.h"

#define GREEN (1u << 6)  // B6
#define RED   (1u << 8)  // B8

static unsigned read_channel(unsigned channel)
{
    ADC1->SQR3 = channel;
    ADC1->CR2 |= ADC_CR2_SWSTART;
    while (!(ADC1->SR & ADC_SR_EOC)) {}
    return ADC1->DR;
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN;
    RCC->APB2ENR |= RCC_APB2ENR_ADC1EN;
    (void)RCC->APB2ENR;

    GPIOA->MODER |= 3u << 2;      // A1 analog
    GPIOB->MODER |= 3u << 2;      // B1 analog
    GPIOB->MODER |= (1u << 12) | (1u << 16); // B6 and B8 outputs
    ADC1->SMPR2 = (7u << 3) | (7u << 27);    // Channels 1 and 9
    ADC1->CR2 = ADC_CR2_ADON;

    SysTick_Config(16000u);
    for (;;) {
        __WFI();
        unsigned input = read_channel(9);  // B1, RV1
        unsigned limit = read_channel(1);  // A1, RV2

        // Equal codes leave both LEDs off.
        unsigned on = input > limit ? GREEN : (input < limit ? RED : 0u);
        unsigned off = (GREEN | RED) & ~on;
        GPIOB->BSRR = on | (off << 16);
    }
}
