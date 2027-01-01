#include "stm32f4xx.h"

static const unsigned codes[] = { 0, 1024, 2048, 3072 };
static unsigned step;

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
            step = (step + 1u) & 3u;
            DAC->DHR12R1 = codes[step];
        }
    }
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOCEN;
    RCC->APB1ENR |= RCC_APB1ENR_DACEN;
    (void)RCC->APB1ENR;

    GPIOA->MODER |= 3u << 8;       // PA4 in analog mode
    DAC->CR = DAC_CR_EN1;          // Channel 1, output buffer on
    DAC->DHR12R1 = codes[0];

    SysTick_Config(16000);         // 1 ms on the 16 MHz reset clock.
    for (;;) {
        __WFI();
        sample_button();
    }
}
