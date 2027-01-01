#include "stm32f4xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOBEN;
    RCC->APB2ENR |= RCC_APB2ENR_USART1EN;
    (void)RCC->APB2ENR;

    GPIOB->AFR[0] |= 0x77u << 24;            // PB6 and PB7 become USART1 (AF7).
    GPIOB->MODER |= (2u << 12) | (2u << 14);

    USART1->BRR = 139;                       // 16 MHz / 115200 baud.
    USART1->CR1 = USART_CR1_TE | USART_CR1_RE | USART_CR1_UE;

    for (;;) {
        while (!(USART1->SR & USART_SR_RXNE)) {}
        char key = (char)USART1->DR;
        if (key >= 'a' && key <= 'y') {
            key++;                           // Answer with the next letter.
        }
        while (!(USART1->SR & USART_SR_TXE)) {}
        USART1->DR = (unsigned char)key;
    }
}
