/*
 * DS18B20 over 1-Wire on a USART in single-wire half-duplex mode (HAL_HalfDuplex_Init), the way
 * the STM32 tutorials and libraries (MaJerle's lwow, controllerstech) do it on a Black Pill:
 * USART1 TX on PA9 is the DQ line, alternate function open drain, a 4.7 kΩ pull-up to 3.3 V.
 *
 *   reset:     9600 baud, send 0xF0 — the start bit and four 0s are the 520 µs reset pulse; a
 *              presence pulse pulls some of the four 1s low, so the echo is not 0xF0.
 *   a bit:     115200 baud, one byte per slot: 0xFF writes a 1 (only the 8.7 µs start bit low),
 *              0x00 a 0 (78 µs low); reading sends 0xFF and a slave's 0 shows as a low echo.
 *
 * The result lands in globals the test reads: presence, the raw temperature, the CRC check.
 */
#include "stm32f4xx_hal.h"

UART_HandleTypeDef huart1;

volatile uint32_t presence;
volatile uint32_t readings;
volatile uint32_t crc_ok;
/* Read slots the last conversion took before the sensor said done. */
volatile uint32_t polls;
volatile int16_t raw;
volatile uint8_t scratchpad[9];

static void set_baud(uint32_t baud) {
  huart1.Init.BaudRate = baud;
  HAL_HalfDuplex_Init(&huart1);
}

static uint8_t transfer(uint8_t out) {
  uint8_t in = 0;
  HAL_UART_Transmit(&huart1, &out, 1, 10);
  HAL_UART_Receive(&huart1, &in, 1, 10);
  return in;
}

static int ow_reset(void) {
  set_baud(9600);
  uint8_t echo = transfer(0xF0);
  set_baud(115200);
  return echo != 0xF0;
}

static int ow_bit(int bit) { return transfer(bit ? 0xFF : 0x00) == 0xFF; }

static uint8_t ow_byte(uint8_t out) {
  uint8_t in = 0;
  for (int i = 0; i < 8; i++)
    if (ow_bit((out >> i) & 1)) in |= 1u << i;
  return in;
}

static uint8_t crc8(const volatile uint8_t *p, int n) {
  uint8_t crc = 0;
  while (n--) {
    uint8_t b = *p++;
    for (int i = 0; i < 8; i++) {
      uint8_t mix = (crc ^ b) & 1;
      crc >>= 1;
      if (mix) crc ^= 0x8C;
      b >>= 1;
    }
  }
  return crc;
}

void HAL_UART_MspInit(UART_HandleTypeDef *h) {
  if (h->Instance != USART1) return;
  __HAL_RCC_USART1_CLK_ENABLE();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  GPIO_InitTypeDef g = {0};
  g.Pin = GPIO_PIN_9;
  g.Mode = GPIO_MODE_AF_OD;
  g.Pull = GPIO_PULLUP;
  g.Speed = GPIO_SPEED_FREQ_HIGH;
  g.Alternate = GPIO_AF7_USART1;
  HAL_GPIO_Init(GPIOA, &g);
}

int main(void) {
  HAL_Init();
  huart1.Instance = USART1;
  huart1.Init.BaudRate = 115200;
  huart1.Init.WordLength = UART_WORDLENGTH_8B;
  huart1.Init.StopBits = UART_STOPBITS_1;
  huart1.Init.Parity = UART_PARITY_NONE;
  huart1.Init.Mode = UART_MODE_TX_RX;
  huart1.Init.HwFlowCtl = UART_HWCONTROL_NONE;
  huart1.Init.OverSampling = UART_OVERSAMPLING_16;
  HAL_HalfDuplex_Init(&huart1);

  for (;;) {
    if (!ow_reset()) {
      presence = 0;
      HAL_Delay(100);
      continue;
    }
    presence = 1;
    ow_byte(0xCC); /* SKIP ROM */
    ow_byte(0x44); /* CONVERT T */
    /* An externally powered DS18B20 answers read slots with 0 until the conversion is done. */
    uint32_t n = 0;
    while (!ow_bit(1) && n < 100000) n++;
    polls = n;
    ow_reset();
    ow_byte(0xCC);
    ow_byte(0xBE); /* READ SCRATCHPAD */
    for (int i = 0; i < 9; i++) scratchpad[i] = ow_byte(0xFF);
    crc_ok = crc8(scratchpad, 8) == scratchpad[8];
    if (crc_ok) raw = (int16_t)(scratchpad[0] | (scratchpad[1] << 8));
    readings++;
  }
}
