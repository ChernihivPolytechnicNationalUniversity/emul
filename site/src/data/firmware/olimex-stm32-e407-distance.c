#include "stm32f4xx.h"

static void say(const char *text)
{
    while (*text) {
        while (!(USART3->SR & USART_SR_TXE)) {}
        USART3->DR = *text++;
    }
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOBEN | RCC_AHB1ENR_GPIOEEN | RCC_AHB1ENR_GPIOGEN;
    RCC->APB1ENR |= RCC_APB1ENR_USART3EN | RCC_APB1ENR_TIM2EN;
    (void)RCC->APB1ENR;

    GPIOG->MODER |= 1u << (12 * 2);             // PG12 (D8): trigger
    GPIOB->AFR[1] |= 7u << (2 * 4);             // PB10 (BOOT TX3): USART3_TX
    GPIOB->MODER |= 2u << (10 * 2);
    USART3->BRR = 16000000 / 115200;
    USART3->CR1 = USART_CR1_UE | USART_CR1_TE;

    TIM2->PSC = 15;                             // One count per microsecond
    TIM2->EGR = TIM_EGR_UG;
    TIM2->CR1 = TIM_CR1_CEN;

    for (;;) {
        TIM2->CNT = 0;
        GPIOG->BSRR = GPIO_BSRR_BS12;
        while (TIM2->CNT < 12) {}
        GPIOG->BSRR = GPIO_BSRR_BR12;

        // PE5 (D4) is a 5 V tolerant input. The echo lasts 58 us per centimetre.
        while (!(GPIOE->IDR & (1u << 5)) && TIM2->CNT < 40000) {}
        unsigned from = TIM2->CNT;
        while ((GPIOE->IDR & (1u << 5)) && TIM2->CNT < 80000) {}
        unsigned cm = (TIM2->CNT - from + 29) / 58;

        char line[] = "000 cm\r\n";
        line[0] += cm / 100 % 10;
        line[1] += cm / 10 % 10;
        line[2] += cm % 10;
        say(line);
        while (TIM2->CNT < 250000) {}
    }
}
