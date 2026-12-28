#include "stm32f4xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN;
    RCC->APB2ENR |= RCC_APB2ENR_SPI1EN;
    (void)RCC->APB2ENR;

    GPIOA->AFR[0] |= 5u << (5 * 4);             // PA5 (D13): SPI1_SCK
    GPIOB->AFR[0] |= 5u << (5 * 4);             // PB5 (D11): SPI1_MOSI
    GPIOA->MODER |= (2u << (5 * 2)) | (1u << (4 * 2));  // PA4 (D10): latch
    GPIOB->MODER |= 2u << (5 * 2);
    SPI1->CR1 = SPI_CR1_MSTR | SPI_CR1_SSM | SPI_CR1_SSI | SPI_CR1_BR | SPI_CR1_SPE;

    SysTick->LOAD = 16000 - 1;
    SysTick->CTRL = SysTick_CTRL_CLKSOURCE_Msk | SysTick_CTRL_ENABLE_Msk;

    for (unsigned light = 1;; light = light == 0x80 ? 1 : light << 1) {
        SPI1->DR = light;
        while (!(SPI1->SR & SPI_SR_TXE) || (SPI1->SR & SPI_SR_BSY)) {}
        GPIOA->BSRR = GPIO_BSRR_BS4;            // The rising edge shows the byte
        GPIOA->BSRR = GPIO_BSRR_BR4;
        for (int ms = 0; ms < 200; ms++)
            while (!(SysTick->CTRL & SysTick_CTRL_COUNTFLAG_Msk)) {}
    }
}
