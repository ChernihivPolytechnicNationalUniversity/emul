#include "main.h"

#define PIXELS 64

static uint8_t frame[PIXELS][3];
static uint16_t widths[sizeof frame * 8 + 1];

static void set(unsigned i, uint8_t red, uint8_t green, uint8_t blue)
{
  frame[i][0] = green;
  frame[i][1] = red;
  frame[i][2] = blue;
}

static unsigned at(unsigned x, unsigned y)
{
  return 8 * y + x;
}

static void draw(void)
{
  static const uint8_t smile[][2] = {{1, 4}, {2, 5}, {3, 6}};

  for (unsigned y = 1; y <= 2; y++)
  {
    set(at(2, y), 0, 0, 0xff);
    set(at(5, y), 0, 0, 0xff);
  }
  for (unsigned i = 0; i < 3; i++)
  {
    unsigned x = smile[i][0], y = smile[i][1];
    set(at(x, y), 0xff, 0, 0);
    set(at(7 - x, y), 0xff, 0, 0);
  }
}

int main(void)
{
  HAL_Init();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_TIM1_CLK_ENABLE();
  __HAL_RCC_DMA2_CLK_ENABLE();
  GPIO_InitTypeDef pin = {.Pin = GPIO_PIN_8, .Mode = GPIO_MODE_AF_PP, .Speed = GPIO_SPEED_FREQ_HIGH, .Alternate = GPIO_AF1_TIM1};
  HAL_GPIO_Init(GPIOA, &pin);

  draw();
  const uint8_t *bytes = &frame[0][0];
  for (unsigned i = 0; i < sizeof frame * 8; i++)
    widths[i] = bytes[i / 8] & (0x80 >> (i % 8)) ? 10 : 5;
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
