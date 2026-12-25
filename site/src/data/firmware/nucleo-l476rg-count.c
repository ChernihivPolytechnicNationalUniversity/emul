#include "stm32l4xx.h"

static unsigned count;

static void show(unsigned value)
{
    // Weight 1 is LD2 on PA5, weight 4 the green LED at D12 (PA6).
    GPIOA->BSRR = (value & 1u) ? GPIO_BSRR_BS5 : GPIO_BSRR_BR5;
    GPIOA->BSRR = (value & 4u) ? GPIO_BSRR_BS6 : GPIO_BSRR_BR6;
    // Weight 2 is the yellow LED at D6 (PB10).
    GPIOB->BSRR = (value & 2u) ? GPIO_BSRR_BS10 : GPIO_BSRR_BR10;
}

static void sample_button(void)
{
    static unsigned down;
    static unsigned changed;
    unsigned sample = !(GPIOC->IDR & (1u << 13));   // USER pulls PC13 low.

    // Accept a change only after ten consecutive samples.
    if (sample == down) {
        changed = 0;
    } else if (++changed == 10) {
        changed = 0;
        down = sample;
        if (down) {
            count = (count + 1u) & 7u;
            show(count);
        }
    }
}

int main(void)
{
    RCC->AHB2ENR |= RCC_AHB2ENR_GPIOAEN | RCC_AHB2ENR_GPIOBEN | RCC_AHB2ENR_GPIOCEN;
    (void)RCC->AHB2ENR;
    show(0);
    GPIOA->MODER = (GPIOA->MODER & ~((3u << 10) | (3u << 12))) | (1u << 10) | (1u << 12);
    GPIOB->MODER = (GPIOB->MODER & ~(3u << 20)) | (1u << 20);
    GPIOC->MODER &= ~(3u << 26);  // PC13 reads USER.

    SysTick_Config(4000);         // 1 ms on the 4 MHz reset clock.
    for (;;) {
        __WFI();
        sample_button();
    }
}
