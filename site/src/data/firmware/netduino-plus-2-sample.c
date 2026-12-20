#include "stm32f4xx.h"

static void print_sample(unsigned value)
{
    char text[] = "A2 = 0000\r\n";
    for (int i = 8; i >= 5; --i) {
        text[i] = '0' + value % 10;
        value /= 10;
    }
    for (int i = 0; text[i]; ++i) {
        while (!(USART6->SR & USART_SR_TXE)) {}
        USART6->DR = text[i];
    }
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN
                  | RCC_AHB1ENR_GPIOCEN;
    RCC->APB2ENR |= RCC_APB2ENR_ADC1EN | RCC_APB2ENR_USART6EN;
    (void)RCC->APB2ENR;
    GPIOA->MODER |= 1u << 20; // Blue LED off
    GPIOB->BSRR = 1u << 2;
    GPIOB->MODER |= 1u << 4;  // PB2 high powers the potentiometer

    GPIOC->AFR[0] |= 8u << 24; // PC6, header 1, AF8 USART6_TX
    GPIOC->MODER |= 2u << 12;
    USART6->BRR = 139;          // 16 MHz / 115200, rounded
    USART6->CR1 = USART_CR1_UE | USART_CR1_TE;

    GPIOC->MODER |= 3u << 4;  // A2 is PC2
    ADC1->SMPR1 = 7u << 6;    // Long sample time for channel 12
    ADC1->SQR3 = 12;
    ADC1->CR2 = ADC_CR2_ADON;

    SysTick_Config(16000);
    for (;;) {
        for (int ms = 0; ms < 250; ++ms) __WFI();
        ADC1->CR2 |= ADC_CR2_SWSTART;
        while (!(ADC1->SR & ADC_SR_EOC)) {}
        print_sample(ADC1->DR);
    }
}
