#include "stm32f4xx.h"

#define STABLE_MS 20u
static const unsigned pin[] = {9, 7, 5, 3, 15, 14, 12}; // a to g on port B
static const uint8_t digit[] = {
    0x3f, 0x06, 0x5b, 0x4f, 0x66,  // 0 to 4, bit 0 is a
    0x6d, 0x7d, 0x07, 0x7f, 0x6f   // 5 to 9, bit 6 is g
};

static void display(unsigned n)
{
    uint32_t update = 0;
    for (unsigned i = 0; i < 7; ++i) {
        // Common anode. For a lit bar write to the reset half of BSRR.
        unsigned low = (digit[n] >> i) & 1u;
        update |= 1u << (pin[i] + 16u * low);
    }
    GPIOB->BSRR = update;
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN;
    (void)RCC->AHB1ENR;
    GPIOA->MODER &= ~(3u << 12);    // External button on A6
    GPIOA->PUPDR = (GPIOA->PUPDR & ~(3u << 12)) | (1u << 12);

    unsigned count = 8;
    display(count);
    for (unsigned i = 0; i < 7; ++i) {
        unsigned shift = 2u * pin[i];
        GPIOB->MODER = (GPIOB->MODER & ~(3u << shift)) | (1u << shift);
    }
    unsigned pressed = 0, different = 0;
    SysTick_Config(16000u);
    for (;;) {
        __WFI();
        unsigned sample = !(GPIOA->IDR & (1u << 6));
        different = (sample != pressed) ? different + 1 : 0;
        if (different == STABLE_MS) {
            pressed = sample;
            different = 0;
            if (pressed) {
                count = (count + 1) % 10;
                display(count);
            }
        }
    }
}
