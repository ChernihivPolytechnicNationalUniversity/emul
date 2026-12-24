#include "stm32f4xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIODEN;
    (void)RCC->AHB1ENR;

    // PA0 already has a pull-down on the Discovery board.
    // Drive LD4, LD3, LD5 and LD6 on PD12 through PD15.
    GPIOD->MODER |= 0x55u << 24;
    const unsigned leds = 0xFu << 12;
    for (;;) {
        unsigned held = GPIOA->IDR & 1u;
        GPIOD->BSRR = held ? (leds << 16) : leds;
    }
}
