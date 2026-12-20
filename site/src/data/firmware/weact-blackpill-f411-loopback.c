#include "stm32f4xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOCEN;
    RCC->APB2ENR |= RCC_APB2ENR_SPI1EN;
    (void)RCC->APB2ENR;

    GPIOC->BSRR = 1u << 13;
    GPIOC->MODER |= 1u << 26;
    // AF5 connects SPI1 to A5 (clock), A6 (input), A7 (output).
    GPIOA->AFR[0] |= 0x555u << 20;
    GPIOA->PUPDR |= 2u << 12;        // A6 reads low without the jumper
    GPIOA->MODER |= 0x2au << 10;
    SPI1->CR1 = SPI_CR1_MSTR | SPI_CR1_SSM | SPI_CR1_SSI
              | (7u << 3) | SPI_CR1_SPE;  // 16 MHz divided by 256

    const uint8_t pattern = 0xA6;
    for (;;) {
        while (!(SPI1->SR & SPI_SR_TXE)) {}
        SPI1->DR = pattern;
        while (!(SPI1->SR & SPI_SR_RXNE)) {}
        uint8_t received = SPI1->DR;
        GPIOC->BSRR = received == pattern ? 1u << 29 : 1u << 13;
        for (volatile unsigned pause = 0; pause < 90; ++pause) {}
    }
}
