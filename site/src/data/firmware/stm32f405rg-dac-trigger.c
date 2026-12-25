#include "stm32f4xx_hal.h"

#define START_CODE 1365U
#define NEXT_CODE  2730U

int main(void)
{
    HAL_Init();  // SysTick wakes the CPU to check the pushbutton.
    __HAL_RCC_GPIOA_CLK_ENABLE();
    __HAL_RCC_DAC_CLK_ENABLE();

    GPIOA->MODER |= GPIO_MODER_MODER4 | GPIO_MODER_MODER5;
    GPIOA->PUPDR |= GPIO_PUPDR_PUPDR0_0;  // Pull PA0 high until pressed

    // Channel 1 waits for a software trigger. Channel 2 updates directly.
    DAC->CR = DAC_CR_TEN1 | DAC_CR_TSEL1;
    DAC->CR |= DAC_CR_EN1 | DAC_CR_EN2;
    HAL_Delay(1);
    DAC->DHR12R1 = START_CODE;
    DAC->SWTRIGR = DAC_SWTRIGR_SWTRIG1;
    HAL_Delay(1);

    // Both channels get the new code. Only PA5 changes immediately.
    DAC->DHR12RD = (NEXT_CODE << 16) | NEXT_CODE;
    while (GPIOA->IDR & GPIO_PIN_0) {
        __WFI();
    }

    // The first press commits the pending value to PA4.
    DAC->SWTRIGR = DAC_SWTRIGR_SWTRIG1;
    for (;;) {
        __WFI();
    }
}
