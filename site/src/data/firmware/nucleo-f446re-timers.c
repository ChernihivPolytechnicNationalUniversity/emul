#include "stm32f4xx.h"

void TIM2_IRQHandler(void)
{
    TIM2->SR = 0;
    GPIOA->ODR ^= 1u << 5;         // LD2 on PA5
}

void TIM3_IRQHandler(void)
{
    TIM3->SR = 0;
    GPIOB->ODR ^= 1u << 10;        // Yellow LED at D6 (PB10)
}

static void start(TIM_TypeDef *timer, unsigned milliseconds)
{
    timer->PSC = 15999;            // 16 MHz / 16000 = 1000 counts a second.
    timer->ARR = milliseconds - 1;
    timer->EGR = TIM_EGR_UG;       // Load the new prescaler now.
    timer->SR = 0;
    timer->DIER = TIM_DIER_UIE;
    timer->CR1 = TIM_CR1_CEN;
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN;
    RCC->APB1ENR |= RCC_APB1ENR_TIM2EN | RCC_APB1ENR_TIM3EN;
    (void)RCC->APB1ENR;

    GPIOA->MODER |= 1u << 10;
    GPIOB->MODER |= 1u << 20;

    NVIC_EnableIRQ(TIM2_IRQn);
    NVIC_EnableIRQ(TIM3_IRQn);
    start(TIM2, 500);
    start(TIM3, 300);

    for (;;) {
        __WFI();
    }
}
