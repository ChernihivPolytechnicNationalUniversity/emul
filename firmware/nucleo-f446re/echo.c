#include "stm32f446xx.h"

void reset(void) {
  RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN;
  RCC->APB1ENR |= RCC_APB1ENR_USART2EN;
  (void)RCC->APB1ENR;
  GPIOA->AFR[0] |= (7u << GPIO_AFRL_AFSEL2_Pos) | (7u << GPIO_AFRL_AFSEL3_Pos);
  GPIOA->MODER |= GPIO_MODER_MODE2_1 | GPIO_MODER_MODE3_1;
  USART2->BRR = 139;
  USART2->CR1 = USART_CR1_UE | USART_CR1_TE | USART_CR1_RE;
  for (;;) {
    while (!(USART2->SR & USART_SR_RXNE)) {}
    uint32_t byte = USART2->DR;
    while (!(USART2->SR & USART_SR_TXE)) {}
    USART2->DR = byte;
  }
}

__attribute__((section(".isr_vector")))
const uintptr_t vectors[] = { 0x20020000, (uintptr_t)reset };
