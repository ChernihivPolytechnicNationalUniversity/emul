#include "stm32f4xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOGEN;
    (void)RCC->AHB1ENR;

    GPIOG->MODER |= 1u << (13 * 2);     // PG13: output
    GPIOG->BSRR = GPIO_BSRR_BS13;       // Drive it high
    for (;;) {}
}
