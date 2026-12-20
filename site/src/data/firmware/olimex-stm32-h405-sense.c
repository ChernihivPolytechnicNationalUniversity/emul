#include "stm32f4xx_hal.h"

// PC4 sees the board's VBUS divider through USBP_E.
// The voltmeter provides a DC return when the bridge opens.
int main(void)
{
    HAL_Init();
    __HAL_RCC_GPIOC_CLK_ENABLE();
    __HAL_RCC_ADC1_CLK_ENABLE();
    GPIOC->MODER |= GPIO_MODER_MODER4;     // PC4, ADC1 channel 14
    GPIOC->BSRR = GPIO_PIN_12;             // STAT is active low
    GPIOC->MODER |= GPIO_MODER_MODER12_0;

    ADC1->SMPR1 = 7U << 12;                // 480 cycles on channel 14
    ADC1->SQR3 = 14U;
    ADC1->CR2 = ADC_CR2_ADON;
    for (;;) {
        HAL_Delay(10);
        ADC1->CR2 |= ADC_CR2_SWSTART;
        while (!(ADC1->SR & ADC_SR_EOC)) {}
        uint32_t sample = ADC1->DR;
        // Above half the analog supply, drive PC12 low to light STAT.
        GPIOC->BSRR = sample >= 2048U ? GPIO_BSRR_BR12 : GPIO_BSRR_BS12;
    }
}
