#include "stm32f4xx.h"

static void send_text(const char *text)
{
    while (*text) {
        while (!(USART2->SR & USART_SR_TXE)) {}
        USART2->DR = (unsigned char)*text++;
    }
}

// Send one character at a time and wait for a reply.
void USART2_IRQHandler(void)
{
    if (USART2->SR & USART_SR_RXNE) {
        char key = (char)USART2->DR;
        if (key == '1') {
            GPIOA->BSRR = GPIO_BSRR_BS7;
            send_text("ON\r\n");
        } else if (key == '0') {
            GPIOA->BSRR = GPIO_BSRR_BR7;
            send_text("OFF\r\n");
        } else {
            send_text("?\r\n");
        }
    }
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN;
    RCC->APB1ENR |= RCC_APB1ENR_USART2EN;
    (void)RCC->APB1ENR;

    // PA7 drives a red LED through 470 ohms. Start with the output low.
    GPIOA->BSRR = GPIO_BSRR_BR7;
    GPIOA->MODER = (GPIOA->MODER & ~(3u << 14)) | (1u << 14);

    // PA2 is TX, PA3 is RX. Both use alternate function 7.
    GPIOA->AFR[0] = (GPIOA->AFR[0] & ~(0xFFu << 8)) | (0x77u << 8);
    GPIOA->MODER = (GPIOA->MODER & ~(0xFu << 4)) | (0xAu << 4);

    // 16 MHz on APB1, 115200 baud, 8N1. A received byte wakes the CPU.
    USART2->BRR = 139;
    USART2->CR1 = USART_CR1_UE | USART_CR1_TE | USART_CR1_RE | USART_CR1_RXNEIE;
    NVIC_EnableIRQ(USART2_IRQn);

    for (;;) __WFI();
}
