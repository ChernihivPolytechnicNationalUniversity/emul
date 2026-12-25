#include "stm32f4xx.h"

static void shift(uint8_t bits)
{
    while (!(SPI2->SR & SPI_SR_TXE)) {}
    SPI2->DR = bits;
    while (SPI2->SR & SPI_SR_BSY) {}
}

static void latch(void)
{
    GPIOB->BSRR = 1u << 12;
    __NOP();
    GPIOB->BSRR = 1u << (12 + 16);
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN;
    RCC->APB1ENR |= RCC_APB1ENR_SPI2EN;
    (void)RCC->APB1ENR;

    GPIOA->PUPDR |= 1u;                // KEY is active low
    // AF5 for B13 and B15, with B12 as an ordinary latch output.
    GPIOB->AFR[1] |= (5u << 20) | (5u << 28);
    GPIOB->MODER |= (2u << 26) | (2u << 30) | (1u << 24);
    SPI2->CR1 = SPI_CR1_MSTR | SPI_CR1_SSM | SPI_CR1_SSI
              | (7u << 3) | SPI_CR1_SPE;
    for (volatile unsigned pause = 0; pause < 500; ++pause) {}

    shift(0x01);  // QA on
    latch();
    shift(0x80);  // QH is next
    while (GPIOA->IDR & 1u) {}
    latch();      // KEY copies the waiting byte to the outputs
    for (;;) __WFI();
}
