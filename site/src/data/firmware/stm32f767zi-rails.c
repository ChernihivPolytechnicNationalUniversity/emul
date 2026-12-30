#include "stm32f7xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOGEN;
    (void)RCC->AHB1ENR;
    GPIOG->MODER |= GPIO_MODER_MODER9_0 | GPIO_MODER_MODER13_0;
    GPIOG->BSRR = GPIO_BSRR_BS9 | GPIO_BSRR_BS13;

    for (;;)
        __WFI();
}
