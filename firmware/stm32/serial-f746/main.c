/* The Open746I-C's serial port: USART1 on PA9/PA10 behind the CP2102, 115200 8N1 on the 16 MHz HSI.
 * One line at the start, then every letter typed comes back in upper case. */
#include "stm32f7xx_hal.h"

static UART_HandleTypeDef huart1;

void HAL_UART_MspInit(UART_HandleTypeDef *h) {
  (void)h;
  __HAL_RCC_USART1_CLK_ENABLE();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  GPIO_InitTypeDef g = {0};
  g.Pin = GPIO_PIN_9 | GPIO_PIN_10;
  g.Mode = GPIO_MODE_AF_PP;
  g.Pull = GPIO_PULLUP;
  g.Speed = GPIO_SPEED_FREQ_HIGH;
  g.Alternate = GPIO_AF7_USART1;
  HAL_GPIO_Init(GPIOA, &g);
}

int main(void) {
  static const char hello[] = "serial ready\r\n";
  HAL_Init();
  huart1.Instance = USART1;
  huart1.Init.BaudRate = 115200;
  huart1.Init.WordLength = UART_WORDLENGTH_8B;
  huart1.Init.StopBits = UART_STOPBITS_1;
  huart1.Init.Parity = UART_PARITY_NONE;
  huart1.Init.Mode = UART_MODE_TX_RX;
  huart1.Init.HwFlowCtl = UART_HWCONTROL_NONE;
  huart1.Init.OverSampling = UART_OVERSAMPLING_16;
  HAL_UART_Init(&huart1);
  HAL_UART_Transmit(&huart1, (const uint8_t *)hello, sizeof hello - 1, HAL_MAX_DELAY);
  for (;;) {
    uint8_t c;
    if (HAL_UART_Receive(&huart1, &c, 1, HAL_MAX_DELAY) != HAL_OK) continue;
    if (c >= 'a' && c <= 'z') c -= 'a' - 'A';
    HAL_UART_Transmit(&huart1, &c, 1, HAL_MAX_DELAY);
  }
}
