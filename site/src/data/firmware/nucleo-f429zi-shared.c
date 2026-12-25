#include "stm32f4xx.h"

// Both D31 and D56 lead to PE2. Press USER to pull the output low.
static void update_output(void)
{
    if (GPIOC->IDR & GPIO_IDR_ID13)
        GPIOE->BSRR = GPIO_BSRR_BR2;
    else
        GPIOE->BSRR = GPIO_BSRR_BS2;
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOCEN | RCC_AHB1ENR_GPIOEEN;
    (void)RCC->AHB1ENR;

    // USER has an external pull-down on PC13.
    GPIOC->MODER &= ~(3u << 26);
    update_output();
    GPIOE->MODER = (GPIOE->MODER & ~(3u << 4)) | (1u << 4);

    // The 16 MHz reset clock gives 16000 cycles per millisecond.
    SysTick_Config(16000);
    for (;;) {
        __WFI();
        update_output();
    }
}
