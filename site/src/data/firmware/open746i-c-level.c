#include "stm32f7xx.h"

static void output(GPIO_TypeDef *port, unsigned pin)
{
    const unsigned shift = 2 * pin;
    port->MODER = (port->MODER & ~(3u << shift)) | (1u << shift);
}

static void show(GPIO_TypeDef *port, unsigned pin, int on)
{
    port->BSRR = 1u << (on ? pin : pin + 16);
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN |
                    RCC_AHB1ENR_GPIOHEN | RCC_AHB1ENR_GPIOIEN;
    RCC->APB2ENR |= RCC_APB2ENR_ADC1EN;
    (void)RCC->APB2ENR;

    output(GPIOB, 6);
    output(GPIOB, 7);
    output(GPIOH, 4);
    output(GPIOI, 8);

    // P1 pin 12 (NSS) carries PA4, also ADC1 input 4.
    GPIOA->MODER |= 3u << 8;
    ADC1->SQR3 = 4;
    ADC1->SMPR2 = 7u << (3 * 4);  // Long sampling time for the wiper.
    ADC1->CR2 = ADC_CR2_ADON;
    SysTick_Config(16000000u / 50u);

    for (;;) {
        __WFI();
        ADC1->CR2 |= ADC_CR2_SWSTART;
        while (!(ADC1->SR & ADC_SR_EOC)) {}
        unsigned code = ADC1->DR;

        // One more light at each fifth of the 12-bit range.
        const unsigned step = 4095u / 5u;
        show(GPIOB, 6, code >= step);
        show(GPIOB, 7, code >= 2 * step);
        show(GPIOH, 4, code >= 3 * step);
        show(GPIOI, 8, code >= 4 * step);
    }
}
