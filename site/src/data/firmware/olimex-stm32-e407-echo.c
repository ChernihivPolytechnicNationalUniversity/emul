#include "stm32f4xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOBEN | RCC_AHB1ENR_GPIOCEN;
    RCC->APB1ENR |= RCC_APB1ENR_USART3EN;
    (void)RCC->APB1ENR;

    GPIOC->BSRR = GPIO_BSRR_BS13;               // LED off: it lights at low level
    GPIOC->MODER |= 1u << (13 * 2);
    GPIOB->AFR[1] |= (7u << (2 * 4)) | (7u << (3 * 4));  // PB10, PB11: USART3
    GPIOB->MODER |= (2u << (10 * 2)) | (2u << (11 * 2));
    USART3->BRR = 16000000 / 115200;
    USART3->CR1 = USART_CR1_UE | USART_CR1_TE | USART_CR1_RE;

    for (;;) {
        while (!(USART3->SR & USART_SR_RXNE)) {}
        char c = (char)USART3->DR;
        GPIOC->ODR ^= 1u << 13;
        if (c >= 'a' && c <= 'z') c -= 'a' - 'A';
        while (!(USART3->SR & USART_SR_TXE)) {}
        USART3->DR = c;
    }
}
