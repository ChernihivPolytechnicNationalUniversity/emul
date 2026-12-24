#include "stm32f4xx.h"

#define RED    (1u << 12)          // B12
#define YELLOW (1u << 15)          // B15
#define GREEN  (1u << 6)           // B6
#define ALL    (RED | YELLOW | GREEN)

static void show(uint32_t lamp, unsigned ms)
{
    // Raise the selected pin and lower the other two together.
    GPIOB->BSRR = lamp | ((ALL ^ lamp) << 16);
    while (ms--) __WFI();
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOBEN;
    (void)RCC->AHB1ENR;
    GPIOB->MODER |= (1u << 24) | (1u << 30) | (1u << 12);
    SysTick_Config(16000u);        // One wake-up per millisecond
    for (;;) {
        show(RED, 1500);
        show(GREEN, 2000);
        show(YELLOW, 500);
    }
}
