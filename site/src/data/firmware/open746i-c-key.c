#include "stm32f7xx.h"

static void send(const char *text)
{
    while (*text) {
        while (!(USART1->ISR & USART_ISR_TXE)) {}
        USART1->TDR = *text++;
    }
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN;
    RCC->APB2ENR |= RCC_APB2ENR_USART1EN;
    (void)RCC->APB2ENR;

    // K1 drives PA0 through JMP6. PB6 drives LED1 through JMP3.
    GPIOA->MODER &= ~3u;
    GPIOB->MODER = (GPIOB->MODER & ~(3u << 12)) | (1u << 12);

    // PA9 uses AF7 for USART1 TX. The bridge is on the board.
    GPIOA->AFR[1] = (GPIOA->AFR[1] & ~(15u << 4)) | (7u << 4);
    GPIOA->MODER = (GPIOA->MODER & ~(3u << 18)) | (2u << 18);
    USART1->BRR = (16000000u + 57600u) / 115200u;
    USART1->CR1 = USART_CR1_TE | USART_CR1_UE;

    // Read the settled key level every 20 ms.
    SysTick_Config(16000000u / 50u);
    unsigned previous = 2;
    for (;;) {
        __WFI();
        unsigned pressed = GPIOA->IDR & 1u;
        if (pressed != previous) {
            GPIOB->BSRR = pressed ? (1u << 6) : (1u << 22);
            send(pressed ? "K1 down   PA0=1   PB6=1\r\n"
                         : "K1 up     PA0=0   PB6=0\r\n");
            previous = pressed;
        }
    }
}
