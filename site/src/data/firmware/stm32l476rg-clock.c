#include "stm32l4xx.h"

// SW1 on PA0 switches the core between its 4 MHz and 16 MHz clocks. D1 on PC7 is lit at 16 MHz.
int main(void)
{
    RCC->AHB2ENR |= RCC_AHB2ENR_GPIOAEN | RCC_AHB2ENR_GPIOCEN;
    (void)RCC->AHB2ENR;
    GPIOA->PUPDR |= 1u << 0;                 // Pull-up on PA0.
    GPIOA->MODER &= ~3u;                     // PA0 is an input.
    GPIOC->MODER = (GPIOC->MODER & ~(3u << 14)) | (1u << 14);

    RCC->CR |= RCC_CR_HSION;
    while (!(RCC->CR & RCC_CR_HSIRDY)) {}

    for (;;) {
        if (GPIOA->IDR & 1u) {               // Released: MSI, 4 MHz.
            GPIOC->BSRR = GPIO_BSRR_BR7;
            RCC->CFGR = RCC->CFGR & ~RCC_CFGR_SW;
        } else {                             // Pressed: HSI, 16 MHz.
            GPIOC->BSRR = GPIO_BSRR_BS7;
            RCC->CFGR = (RCC->CFGR & ~RCC_CFGR_SW) | RCC_CFGR_SW_HSI;
        }
    }
}
