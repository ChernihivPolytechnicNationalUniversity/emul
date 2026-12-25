#include "stm32f4xx.h"

static void send_text(const char *text)
{
    while (*text) {
        while (!(USART2->SR & USART_SR_TXE)) {}
        USART2->DR = (unsigned char)*text++;
    }
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN;
    RCC->APB1ENR |= RCC_APB1ENR_USART2EN;
    (void)RCC->APB1ENR;

    // Route USART2 TX to PA2 with alternate function 7.
    GPIOA->AFR[0] = (GPIOA->AFR[0] & ~(15u << 8)) | (7u << 8);
    GPIOA->MODER = (GPIOA->MODER & ~(3u << 4)) | (2u << 4);

    // Reset clock, 16 MHz on APB1. Round the divider for 115200 baud.
    USART2->BRR = 139;
    USART2->CR1 = USART_CR1_UE | USART_CR1_TE;

    send_text("F429\r\n");
    while (!(USART2->SR & USART_SR_TC)) {}

    for (;;) __WFI();
}
