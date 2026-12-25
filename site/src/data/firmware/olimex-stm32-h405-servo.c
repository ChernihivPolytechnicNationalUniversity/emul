#include "stm32f4xx_hal.h"

// PC8 on EXT2 drives the SG90 signal. The timer runs from the 16 MHz HSI.
#define REST_US 1250U
#define HELD_US 1750U

int main(void)
{
    HAL_Init();
    __HAL_RCC_GPIOA_CLK_ENABLE();
    __HAL_RCC_GPIOC_CLK_ENABLE();
    __HAL_RCC_TIM3_CLK_ENABLE();

    GPIOC->AFR[1] = GPIO_AF2_TIM3;       // PC8, alternate function 2
    GPIOC->MODER |= GPIO_MODER_MODER8_1;
    TIM3->PSC = 16U - 1U;                // One tick per microsecond
    TIM3->ARR = 20000U - 1U;             // One pulse every 20 ms
    TIM3->CCR3 = REST_US;
    TIM3->CCMR2 = (6U << 4) | TIM_CCMR2_OC3PE;  // PWM mode 1 with preload
    TIM3->CCER = TIM_CCER_CC3E;
    TIM3->EGR = TIM_EGR_UG;
    TIM3->CR1 = TIM_CR1_CEN;

    for (;;) {
        // BUT on PA0 goes low when pressed. Preload keeps each pulse intact.
        TIM3->CCR3 = (GPIOA->IDR & GPIO_PIN_0) ? REST_US : HELD_US;
        __WFI();
    }
}
