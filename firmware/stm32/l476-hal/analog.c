#ifdef ANALOG
#include <stdio.h>
#include "board.h"

#define PWM_STEPS 1000U

static ADC_HandleTypeDef adc;
static DMA_HandleTypeDef samplesDma;
static TIM_HandleTypeDef pwm;
static TIM_HandleTypeDef trigger;
static volatile uint16_t samples[2];
static volatile uint32_t sequences;

void DMA1_Channel1_IRQHandler(void)
{
  HAL_DMA_IRQHandler(&samplesDma);
}

void HAL_ADC_ConvCpltCallback(ADC_HandleTypeDef *from)
{
  (void)from;
  sequences++;
  __HAL_TIM_SET_COMPARE(&pwm, TIM_CHANNEL_3, samples[0] * PWM_STEPS / 4095U);
}

static void Pwm_Init(void)
{
  GPIO_InitTypeDef d6 = {0};
  TIM_OC_InitTypeDef channel = {0};

  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_TIM2_CLK_ENABLE();
  d6.Pin = GPIO_PIN_10;
  d6.Mode = GPIO_MODE_AF_PP;
  d6.Alternate = GPIO_AF1_TIM2;
  HAL_GPIO_Init(GPIOB, &d6);

  pwm.Instance = TIM2;
  pwm.Init.Prescaler = 80 - 1;
  pwm.Init.CounterMode = TIM_COUNTERMODE_UP;
  pwm.Init.Period = PWM_STEPS - 1;
  pwm.Init.ClockDivision = TIM_CLOCKDIVISION_DIV1;
  pwm.Init.AutoReloadPreload = TIM_AUTORELOAD_PRELOAD_ENABLE;
  channel.OCMode = TIM_OCMODE_PWM1;
  channel.OCPolarity = TIM_OCPOLARITY_HIGH;
  if (HAL_TIM_PWM_Init(&pwm) != HAL_OK || HAL_TIM_PWM_ConfigChannel(&pwm, &channel, TIM_CHANNEL_3) != HAL_OK)
    Fail();
  if (HAL_TIM_PWM_Start(&pwm, TIM_CHANNEL_3) != HAL_OK)
    Fail();
}

static void Trigger_Init(void)
{
  TIM_MasterConfigTypeDef master = {0};

  __HAL_RCC_TIM6_CLK_ENABLE();
  trigger.Instance = TIM6;
  trigger.Init.Prescaler = 8000 - 1;
  trigger.Init.CounterMode = TIM_COUNTERMODE_UP;
  trigger.Init.Period = 100 - 1;
  master.MasterOutputTrigger = TIM_TRGO_UPDATE;
  master.MasterSlaveMode = TIM_MASTERSLAVEMODE_DISABLE;
  if (HAL_TIM_Base_Init(&trigger) != HAL_OK || HAL_TIMEx_MasterConfigSynchronization(&trigger, &master) != HAL_OK)
    Fail();
}

static void Adc_Init(void)
{
  RCC_PeriphCLKInitTypeDef clock = {0};
  GPIO_InitTypeDef a0 = {0};
  ADC_ChannelConfTypeDef channel = {0};

  clock.PeriphClockSelection = RCC_PERIPHCLK_ADC;
  clock.AdcClockSelection = RCC_ADCCLKSOURCE_PLLSAI1;
  clock.PLLSAI1.PLLSAI1Source = RCC_PLLSOURCE_HSI;
  clock.PLLSAI1.PLLSAI1M = 1;
  clock.PLLSAI1.PLLSAI1N = 8;
  clock.PLLSAI1.PLLSAI1P = RCC_PLLP_DIV7;
  clock.PLLSAI1.PLLSAI1Q = RCC_PLLQ_DIV2;
  clock.PLLSAI1.PLLSAI1R = RCC_PLLR_DIV2;
  clock.PLLSAI1.PLLSAI1ClockOut = RCC_PLLSAI1_ADC1CLK;
  if (HAL_RCCEx_PeriphCLKConfig(&clock) != HAL_OK)
    Fail();

  __HAL_RCC_ADC_CLK_ENABLE();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  a0.Pin = GPIO_PIN_0;
  a0.Mode = GPIO_MODE_ANALOG_ADC_CONTROL;
  HAL_GPIO_Init(GPIOA, &a0);

  __HAL_RCC_DMA1_CLK_ENABLE();
  samplesDma.Instance = DMA1_Channel1;
  samplesDma.Init.Request = DMA_REQUEST_0;
  samplesDma.Init.Direction = DMA_PERIPH_TO_MEMORY;
  samplesDma.Init.PeriphInc = DMA_PINC_DISABLE;
  samplesDma.Init.MemInc = DMA_MINC_ENABLE;
  samplesDma.Init.PeriphDataAlignment = DMA_PDATAALIGN_HALFWORD;
  samplesDma.Init.MemDataAlignment = DMA_MDATAALIGN_HALFWORD;
  samplesDma.Init.Mode = DMA_CIRCULAR;
  samplesDma.Init.Priority = DMA_PRIORITY_LOW;
  if (HAL_DMA_Init(&samplesDma) != HAL_OK)
    Fail();
  __HAL_LINKDMA(&adc, DMA_Handle, samplesDma);
  HAL_NVIC_SetPriority(DMA1_Channel1_IRQn, 0, 0);
  HAL_NVIC_EnableIRQ(DMA1_Channel1_IRQn);

  adc.Instance = ADC1;
  adc.Init.ClockPrescaler = ADC_CLOCK_ASYNC_DIV1;
  adc.Init.Resolution = ADC_RESOLUTION_12B;
  adc.Init.DataAlign = ADC_DATAALIGN_RIGHT;
  adc.Init.ScanConvMode = ADC_SCAN_ENABLE;
  adc.Init.EOCSelection = ADC_EOC_SEQ_CONV;
  adc.Init.NbrOfConversion = 2;
  adc.Init.ExternalTrigConv = ADC_EXTERNALTRIG_T6_TRGO;
  adc.Init.ExternalTrigConvEdge = ADC_EXTERNALTRIGCONVEDGE_RISING;
  adc.Init.DMAContinuousRequests = ENABLE;
  adc.Init.Overrun = ADC_OVR_DATA_OVERWRITTEN;
  if (HAL_ADC_Init(&adc) != HAL_OK)
    Fail();

  channel.Channel = ADC_CHANNEL_5;
  channel.Rank = ADC_REGULAR_RANK_1;
  channel.SamplingTime = ADC_SAMPLETIME_247CYCLES_5;
  channel.SingleDiff = ADC_SINGLE_ENDED;
  channel.OffsetNumber = ADC_OFFSET_NONE;
  if (HAL_ADC_ConfigChannel(&adc, &channel) != HAL_OK)
    Fail();
  channel.Channel = ADC_CHANNEL_VREFINT;
  channel.Rank = ADC_REGULAR_RANK_2;
  channel.SamplingTime = ADC_SAMPLETIME_640CYCLES_5;
  if (HAL_ADC_ConfigChannel(&adc, &channel) != HAL_OK)
    Fail();

  if (HAL_ADCEx_Calibration_Start(&adc, ADC_SINGLE_ENDED) != HAL_OK)
    Fail();
  if (HAL_ADC_Start_DMA(&adc, (uint32_t *)samples, 2) != HAL_OK)
    Fail();
}

int main(void)
{
  HAL_Init();
  Clock_80MHz();
  Console_Init();
  Pwm_Init();
  Trigger_Init();
  Adc_Init();
  if (HAL_TIM_Base_Start(&trigger) != HAL_OK)
    Fail();

  uint32_t next = HAL_GetTick();
  while (1)
  {
    while ((int32_t)(HAL_GetTick() - next) < 0)
    {
    }
    next += 250;
    const uint32_t a0 = samples[0], vrefint = samples[1], count = sequences;
    if (vrefint)
      printf("%lu ms: %lu sequences, A0 %lu, VREFINT %lu, VDDA %lu mV\r\n", HAL_GetTick(), count, a0, vrefint, __HAL_ADC_CALC_VREFANALOG_VOLTAGE(vrefint, ADC_RESOLUTION_12B));
  }
}
#endif
