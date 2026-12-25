#include "stm32f4xx_hal.h"

// RV1 feeds PA1. PA4 follows the complementary voltage.
// PV1 reads the wiper voltage minus the DAC output.
int main(void)
{
    HAL_Init();
    __HAL_RCC_GPIOA_CLK_ENABLE();
    __HAL_RCC_ADC1_CLK_ENABLE();
    __HAL_RCC_DAC_CLK_ENABLE();
    GPIOA->MODER |= GPIO_MODER_MODER1 | GPIO_MODER_MODER4;

    ADC1->SMPR2 = 7U << 3;                // 480 cycles on channel 1
    ADC1->SQR3 = 1U;
    ADC1->CR2 = ADC_CR2_ADON;
    DAC->CR = DAC_CR_EN1;

    for (;;) {
        HAL_Delay(5);
        ADC1->CR2 |= ADC_CR2_SWSTART;
        while (!(ADC1->SR & ADC_SR_EOC)) {}
        uint32_t wiper = ADC1->DR;
        DAC->DHR12R1 = 4095U - wiper;
    }
}
