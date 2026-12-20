#include "stm32f4xx.h"

static void send(const char *s)
{
    while (*s) {
        while (!(USART1->SR & USART_SR_TXE)) {}
        USART1->DR = (uint8_t)*s++;
    }
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN | RCC_AHB1ENR_GPIOCEN;
    RCC->APB2ENR |= RCC_APB2ENR_USART1EN;
    (void)RCC->APB2ENR;

    GPIOC->BSRR = 1u << 13;   // C13 high turns the blue LED off
    GPIOC->MODER |= 1u << 26;

    // USART1 uses AF7 on both pins, even though they are on different ports.
    GPIOB->AFR[0] |= 7u << 24;  // B6 sends
    GPIOB->MODER |= 2u << 12;
    GPIOA->AFR[1] |= 7u << 8;   // A10 receives
    GPIOA->MODER |= 2u << 20;
    USART1->BRR = 1667;         // 16 MHz peripheral clock, 9600 baud
    USART1->CR1 = USART_CR1_UE | USART_CR1_TE | USART_CR1_RE;
    send("F411 ready\r\n");
    for (;;) {
        while (!(USART1->SR & USART_SR_RXNE)) {}
        uint8_t command = USART1->DR;
        if (command == '1') {
            GPIOC->BSRR = 1u << (13 + 16);
            send("C13 ON\r\n");
        } else if (command == '0') {
            GPIOC->BSRR = 1u << 13;
            send("C13 OFF\r\n");
        }
    }
}
