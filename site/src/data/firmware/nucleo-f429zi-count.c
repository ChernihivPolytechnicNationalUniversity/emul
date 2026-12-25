#include "stm32f4xx.h"

static unsigned count;

static void show(unsigned value)
{
    // Bit weights 1, 2 and 4 light LD1 (green), LD2 (blue), LD3 (red).
    uint32_t leds = 0;
    if (value & 1u) leds |= 1u << 0;
    if (value & 2u) leds |= 1u << 7;
    if (value & 4u) leds |= 1u << 14;
    const uint32_t mask = (1u << 0) | (1u << 7) | (1u << 14);
    GPIOB->BSRR = leds | ((mask & ~leds) << 16);

    // The external yellow LED at D6 (PE9) has weight 8.
    GPIOE->BSRR = (value & 8u) ? GPIO_BSRR_BS9 : GPIO_BSRR_BR9;
}

static void sample_button(void)
{
    static unsigned down;
    static unsigned changed;
    unsigned sample = (GPIOC->IDR >> 13) & 1u;

    // Accept a change only after ten consecutive samples.
    if (sample == down) {
        changed = 0;
    } else if (++changed == 10) {
        changed = 0;
        down = sample;
        if (down) {
            count = (count + 1u) & 15u;
            show(count);
        }
    }
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOBEN | RCC_AHB1ENR_GPIOCEN | RCC_AHB1ENR_GPIOEEN;
    (void)RCC->AHB1ENR;
    GPIOC->MODER &= ~(3u << 26);   // PC13 reads USER.
    GPIOB->MODER = (GPIOB->MODER & ~((3u << 0) | (3u << 14) | (3u << 28)))
                  | (1u << 0) | (1u << 14) | (1u << 28);
    GPIOE->MODER = (GPIOE->MODER & ~(3u << 18)) | (1u << 18);
    show(0);

    SysTick_Config(16000);        // 1 ms on the 16 MHz reset clock.
    for (;;) {
        __WFI();
        sample_button();
    }
}
