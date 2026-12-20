#include "stm32f4xx_hal.h"

// PA4 drives the load. PA5 gives a reference with only a meter attached.
#define DAC_CODE 2730U

int main(void)
{
    __HAL_RCC_GPIOA_CLK_ENABLE();
    __HAL_RCC_DAC_CLK_ENABLE();

    GPIOA->MODER |= GPIO_MODER_MODER4 | GPIO_MODER_MODER5;
    DAC->CR = DAC_CR_EN1 | DAC_CR_EN2;

    // One write loads PA4 in bits 11..0 and PA5 in bits 27..16.
    DAC->DHR12RD = (DAC_CODE << 16) | DAC_CODE;

    for (;;) {
        __WFI();
    }
}
