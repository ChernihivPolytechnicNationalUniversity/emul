#include "stm32f4xx.h"

#define RED    (1u << 6)           // B6
#define GREEN  (1u << 12)          // B12
#define BLUE   (1u << 15)          // B15
#define ALL    (RED | GREEN | BLUE)

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN;
    (void)RCC->AHB1ENR;
    GPIOA->MODER &= ~3u;           // KEY on A0
    GPIOA->PUPDR = (GPIOA->PUPDR & ~3u) | 1u;
    GPIOB->MODER |= (1u << 12) | (1u << 24) | (1u << 30);

    const uint32_t colours[] = {RED, GREEN, BLUE};
    unsigned index = 0;
    unsigned was_down = 0;
    SysTick_Config(16000u);
    for (;;) {
        __WFI();
        unsigned down = !(GPIOA->IDR & 1u);
        if (down && !was_down)
            index = (index + 1) % 3;
        was_down = down;
        uint32_t colour = colours[index];
        GPIOB->BSRR = colour | ((ALL ^ colour) << 16);
    }
}
