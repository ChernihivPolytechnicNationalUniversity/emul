#include "stm32f4xx.h"

// With the LED wired to +3.3 V, a low PA5 lets current flow.
#define LED_PIN 5u
#define LIGHT_ON 1

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN;
    (void)RCC->AHB1ENR;

    // Preload the output latch before enabling the push-pull driver.
    GPIOA->BSRR = LIGHT_ON ? (1u << (LED_PIN + 16u)) : (1u << LED_PIN);
    GPIOA->MODER = (GPIOA->MODER & ~(3u << (2u * LED_PIN)))
                 | (1u << (2u * LED_PIN));

    // The output latch holds its level even when the core sleeps.
    for (;;) __WFI();
}
