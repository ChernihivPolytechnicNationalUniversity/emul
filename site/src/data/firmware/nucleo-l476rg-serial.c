#include "stm32l4xx.h"

static void send(const char *text)
{
    while (*text) {
        while (!(USART2->ISR & USART_ISR_TXE)) {}
        USART2->TDR = (unsigned char)*text++;
    }
}

int main(void)
{
    RCC->AHB2ENR |= RCC_AHB2ENR_GPIOAEN;
    RCC->APB1ENR1 |= RCC_APB1ENR1_USART2EN;
    (void)RCC->APB1ENR1;

    // PA2 and PA3 become USART2 (AF7), PA5 drives LD2.
    GPIOA->AFR[0] = (GPIOA->AFR[0] & ~0xFF00u) | 0x7700u;
    GPIOA->MODER = (GPIOA->MODER & ~((3u << 4) | (3u << 6) | (3u << 10)))
                  | (2u << 4) | (2u << 6) | (1u << 10);

    USART2->BRR = 417;            // 4 MHz / 9600 baud.
    USART2->CR1 = USART_CR1_TE | USART_CR1_RE | USART_CR1_UE;
    send("Type 1 or 0\r\n");

    for (;;) {
        while (!(USART2->ISR & USART_ISR_RXNE)) {}
        char key = (char)USART2->RDR;
        if (key == '1') {
            GPIOA->BSRR = GPIO_BSRR_BS5;
            send("LD2 on\r\n");
        } else if (key == '0') {
            GPIOA->BSRR = GPIO_BSRR_BR5;
            send("LD2 off\r\n");
        }
    }
}
