#include "stm32f4xx_hal.h"

// A 12-bit code ranges from 0 to 4095. Measure PA4 relative to VSS.
#define DAC_CODE 1365U

int main(void)
{
    __HAL_RCC_GPIOA_CLK_ENABLE();
    __HAL_RCC_DAC_CLK_ENABLE();

    GPIOA->MODER |= GPIO_MODER_MODER4;   // PA4 in analog mode
    DAC->CR = DAC_CR_EN1;              // Buffered channel 1, no trigger
    DAC->DHR12R1 = DAC_CODE;

    for (;;) {
        __WFI();                       // The DAC holds its output
    }
}
