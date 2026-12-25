#include "stm32f4xx_hal.h"

// Bit 0 selects a, bit 1 selects b, through bit 6 for g.
static const uint8_t patterns[] = {
    0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F
};

static void show(unsigned digit)
{
    uint32_t on = (uint32_t)patterns[digit] << 8;
    uint32_t off = 0x7F00u & ~on;
    GPIOD->BSRR = on | (off << 16);
}

int main(void)
{
    HAL_Init();
    __HAL_RCC_GPIOD_CLK_ENABLE();

    // On reset PD0 is an input. Use the internal pull-up.
    GPIOD->PUPDR |= 1u;
    for (unsigned pin = 8; pin <= 14; ++pin) {
        GPIOD->MODER |= 1u << (2 * pin);
    }

    unsigned digit = 0;
    unsigned pressed = 0;
    unsigned samples = 0;
    show(digit);

    for (;;) {
        // SysTick wakes the core every millisecond.
        __WFI();
        unsigned active = (GPIOD->IDR & 1u) == 0;
        if (active == pressed) {
            samples = 0;
        } else if (++samples == 10) {
            samples = 0;
            pressed = active;
            if (pressed) {
                digit = (digit + 1) % 10;
                show(digit);
            }
        }
    }
}
