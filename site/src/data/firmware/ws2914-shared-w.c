#include "main.h"

static const uint8_t frame[] = {0x80, 0x00, 0x80, 0x00, 0xff, 0xff, 0x00, 0x00, 0x00, 0x00, 0xff, 0xff};
static uint16_t widths[sizeof frame * 8 + 1];

int main(void)
{
  HAL_Init();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_TIM1_CLK_ENABLE();
  __HAL_RCC_DMA2_CLK_ENABLE();
  GPIO_InitTypeDef pin = {.Pin = GPIO_PIN_8, .Mode = GPIO_MODE_AF_PP, .Speed = GPIO_SPEED_FREQ_HIGH, .Alternate = GPIO_AF1_TIM1};
  HAL_GPIO_Init(GPIOA, &pin);

  for (unsigned i = 0; i < sizeof frame * 8; i++)
    widths[i] = frame[i / 8] & (0x80 >> (i % 8)) ? 10 : 5;
  widths[sizeof frame * 8] = 0;

  TIM1->ARR = 20 - 1;
  TIM1->CCMR1 = TIM_CCMR1_OC1M_2 | TIM_CCMR1_OC1M_1 | TIM_CCMR1_OC1PE;
  TIM1->CCER = TIM_CCER_CC1E;
  TIM1->BDTR = TIM_BDTR_MOE;
  TIM1->DIER = TIM_DIER_UDE;
  DMA2_Stream5->PAR = (uint32_t)&TIM1->CCR1;
  while (1)
  {
    TIM1->CR1 = 0;
    DMA2_Stream5->CR = 0;
    while (DMA2_Stream5->CR & DMA_SxCR_EN) {}
    DMA2->HIFCR = 0x0f40;
    DMA2_Stream5->M0AR = (uint32_t)widths;
    DMA2_Stream5->NDTR = sizeof widths / sizeof widths[0];
    DMA2_Stream5->CR = DMA_SxCR_CHSEL_2 | DMA_SxCR_CHSEL_1 | DMA_SxCR_MSIZE_0 | DMA_SxCR_PSIZE_0 | DMA_SxCR_MINC | DMA_SxCR_DIR_0 | DMA_SxCR_EN;
    TIM1->EGR = TIM_EGR_UG;
    TIM1->CR1 = TIM_CR1_CEN;
    HAL_Delay(20);
  }
}
