#include "board.h"

static UART_HandleTypeDef console;

void Fail(void)
{
  __disable_irq();
  while (1)
  {
  }
}

void Clock_80MHz(void)
{
  RCC_OscInitTypeDef osc = {0};
  RCC_ClkInitTypeDef clk = {0};

  if (HAL_PWREx_ControlVoltageScaling(PWR_REGULATOR_VOLTAGE_SCALE1) != HAL_OK)
    Fail();

  osc.OscillatorType = RCC_OSCILLATORTYPE_HSI;
  osc.HSIState = RCC_HSI_ON;
  osc.HSICalibrationValue = RCC_HSICALIBRATION_DEFAULT;
  osc.PLL.PLLState = RCC_PLL_ON;
  osc.PLL.PLLSource = RCC_PLLSOURCE_HSI;
  osc.PLL.PLLM = 1;
  osc.PLL.PLLN = 10;
  osc.PLL.PLLP = RCC_PLLP_DIV7;
  osc.PLL.PLLQ = RCC_PLLQ_DIV2;
  osc.PLL.PLLR = RCC_PLLR_DIV2;
  if (HAL_RCC_OscConfig(&osc) != HAL_OK)
    Fail();

  clk.ClockType = RCC_CLOCKTYPE_HCLK | RCC_CLOCKTYPE_SYSCLK | RCC_CLOCKTYPE_PCLK1 | RCC_CLOCKTYPE_PCLK2;
  clk.SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK;
  clk.AHBCLKDivider = RCC_SYSCLK_DIV1;
  clk.APB1CLKDivider = RCC_HCLK_DIV1;
  clk.APB2CLKDivider = RCC_HCLK_DIV1;
  if (HAL_RCC_ClockConfig(&clk, FLASH_LATENCY_4) != HAL_OK)
    Fail();
}

void Console_Init(void)
{
  GPIO_InitTypeDef pins = {0};

  __HAL_RCC_USART2_CLK_ENABLE();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  pins.Pin = GPIO_PIN_2 | GPIO_PIN_3;
  pins.Mode = GPIO_MODE_AF_PP;
  pins.Pull = GPIO_NOPULL;
  pins.Speed = GPIO_SPEED_FREQ_VERY_HIGH;
  pins.Alternate = GPIO_AF7_USART2;
  HAL_GPIO_Init(GPIOA, &pins);

  console.Instance = USART2;
  console.Init.BaudRate = 115200;
  console.Init.WordLength = UART_WORDLENGTH_8B;
  console.Init.StopBits = UART_STOPBITS_1;
  console.Init.Parity = UART_PARITY_NONE;
  console.Init.Mode = UART_MODE_TX_RX;
  console.Init.HwFlowCtl = UART_HWCONTROL_NONE;
  console.Init.OverSampling = UART_OVERSAMPLING_16;
  if (HAL_UART_Init(&console) != HAL_OK)
    Fail();
}

int _write(int file, char *text, int length)
{
  (void)file;
  HAL_UART_Transmit(&console, (uint8_t *)text, (uint16_t)length, HAL_MAX_DELAY);
  return length;
}

void LD2_Init(void)
{
  GPIO_InitTypeDef led = {0};

  __HAL_RCC_GPIOA_CLK_ENABLE();
  led.Pin = GPIO_PIN_5;
  led.Mode = GPIO_MODE_OUTPUT_PP;
  HAL_GPIO_Init(GPIOA, &led);
}
