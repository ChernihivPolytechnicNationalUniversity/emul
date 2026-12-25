#include "stm32f7xx.h"

enum { GREEN = 2, TOGGLE_MS = 100 };

void TIM2_IRQHandler(void)
{
    TIM2->SR = 0;
    // The low half of BSRR sets a bit, the high half clears it.
    const uint32_t led = 1u << GREEN;
    GPIOE->BSRR = (GPIOE->ODR & led) ? (led << 16) : led;
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOEEN;
    RCC->APB1ENR |= RCC_APB1ENR_TIM2EN;
    (void)RCC->APB1ENR;

    GPIOE->MODER = (GPIOE->MODER & ~(3u << (2 * GREEN))) | (1u << (2 * GREEN));

    // Leave the clock tree at reset settings. TIM2 receives 16 MHz.
    TIM2->PSC = 16000 - 1;             // One tick per millisecond.
    TIM2->ARR = TOGGLE_MS - 1;         // Count from 0 to 99 inclusive.
    TIM2->EGR = TIM_EGR_UG;            // Load the prescaler before starting.
    TIM2->SR = 0;                      // Discard the software update flag.
    TIM2->DIER = TIM_DIER_UIE;
    NVIC_EnableIRQ(TIM2_IRQn);
    TIM2->CR1 = TIM_CR1_CEN;

    for (;;) {
        __WFI();
    }
}
