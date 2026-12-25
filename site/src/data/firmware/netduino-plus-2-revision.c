#include "stm32f4xx.h"

static uint8_t transfer(uint8_t byte)
{
    while (!(SPI1->SR & SPI_SR_TXE)) {}
    *(volatile uint8_t *)&SPI1->DR = byte;
    while (!(SPI1->SR & SPI_SR_RXNE)) {}
    return *(volatile uint8_t *)&SPI1->DR;
}

static uint8_t enc(uint8_t command, uint8_t data)
{
    GPIOC->BSRR = 1u << (8 + 16); // PC8 selects the ENC28J60
    transfer(command);
    uint8_t reply = transfer(data);
    while (SPI1->SR & SPI_SR_BSY) {}
    GPIOC->BSRR = 1u << 8;
    return reply;
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN
                  | RCC_AHB1ENR_GPIOCEN | RCC_AHB1ENR_GPIODEN;
    RCC->APB2ENR |= RCC_APB2ENR_SPI1EN;
    (void)RCC->APB2ENR;
    GPIOA->MODER |= 1u << 20; // Blue LED off
    // PB13, PB14 and PB15 are digital pins 13, 12 and 11.
    GPIOB->MODER |= (1u << 26) | (1u << 28) | (1u << 30);
    GPIOC->BSRR = 1u << 8; // CS high
    GPIOC->MODER |= 1u << 16;
    GPIOD->MODER |= 1u << 4; // PD2 holds RESET low

    // Route the 25 MHz crystal to MCO1 on PA8. CPU stays at 16 MHz.
    RCC->CR |= RCC_CR_HSEON;
    while (!(RCC->CR & RCC_CR_HSERDY)) {}
    RCC->CFGR |= RCC_CFGR_MCO1_1;
    GPIOA->OSPEEDR |= 3u << 16;
    GPIOA->MODER |= 2u << 16;

    // SPI1 uses AF5 on PA5 (SCK), PA7 (MOSI) and PB4 (MISO).
    GPIOA->OSPEEDR |= (3u << 10) | (3u << 14);
    GPIOA->AFR[0] |= (5u << 20) | (5u << 28);
    GPIOA->MODER |= (2u << 10) | (2u << 14);
    GPIOB->AFR[0] |= 5u << 16;
    GPIOB->MODER = (GPIOB->MODER & ~(3u << 8)) | (2u << 8);
    SPI1->CR1 = SPI_CR1_BR_1 | SPI_CR1_MSTR | SPI_CR1_SSI | SPI_CR1_SSM | SPI_CR1_SPE;

    SysTick_Config(16000);
    GPIOC->MODER |= 1u << 30; // PC15 low powers the Ethernet chip
    for (int ms = 0; ms < 10; ++ms) __WFI();
    GPIOD->BSRR = 1u << 2;    // Release reset
    for (int ms = 0; ms < 3; ++ms) __WFI();

    if (enc(0x1D, 0) & 1u) {  // ESTAT.CLKRDY
        enc(0x9F, 3);          // Set both bank bits in ECON1
        uint8_t revision = enc(0x12, 0); // Bank 3, EREVID
        if (revision & 4u) GPIOB->BSRR = 1u << 13;
        if (revision & 2u) GPIOB->BSRR = 1u << 14;
        if (revision & 1u) GPIOB->BSRR = 1u << 15;
    }
    for (;;) __WFI();
}
