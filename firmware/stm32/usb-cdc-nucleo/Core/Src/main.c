/*
 * USB CDC on a NUCLEO-F429ZI's CN13 (USB OTG FS, Micro-AB), the way STM32CubeMX generates it for
 * the board: HSE in bypass from the ST-LINK's 8 MHz MCO, PLLM 4, PLLN 168, PLLP 2, PLLQ 7 —
 * 168 MHz SYSCLK and 48 MHz on PLLQ (180 MHz leaves no PLLQ that makes 48 MHz, so CubeMX drops
 * to 168 MHz once USB is on) — OTG_FS in Device_Only mode with VBUS sensing on PA9, ST's USB
 * Device Library (CDC class).
 *
 * The program: while the PC holds DTR on the CDC port, "tick N" every 200 ms and LD1 (PB0)
 * toggles; bytes from the PC come back upper-cased; "?" answers with the line coding and DTR
 * the PC set. Beside it, on the ST-LINK's virtual COM port (USART3, PD8/PD9, 115200 8N1),
 * "vcp N" every 200 ms and every byte echoed lower-cased — both ports at once.
 *
 * The board's USB pins as CubeMX's NUCLEO-F429ZI preset has them: PG6 USB_PowerSwitchOn (U12
 * EN, output, low: the board does not drive VBUS in device mode), PG7 USB_OverCurrent (input).
 */
#include "main.h"
#include "usb_device.h"
#include "usbd_cdc_if.h"
#include <stdio.h>
#include <string.h>

static void SystemClock_Config(void);
static void MX_GPIO_Init(void);
static void MX_USART3_UART_Init(void);

UART_HandleTypeDef huart3;
volatile uint32_t ticks_sent;
volatile uint32_t vcp_sent;

int main(void)
{
  HAL_Init();
  SystemClock_Config();
  MX_GPIO_Init();
  MX_USART3_UART_Init();
  MX_USB_DEVICE_Init();

  uint32_t next = HAL_GetTick() + 200;
  char line[64];
  for (;;) {
    uint8_t buf[64];
    uint32_t n = CDC_Read(buf, sizeof buf);
    for (uint32_t i = 0; i < n; i++) {
      if (buf[i] == '?') {
        int len = snprintf(line, sizeof line, "baud %lu dtr %u rts %u\r\n", (unsigned long)cdc_baud, cdc_dtr, cdc_rts);
        while (CDC_Transmit_FS((uint8_t *)line, (uint16_t)len) == USBD_BUSY) {}
      } else {
        uint8_t c = buf[i];
        if (c >= 'a' && c <= 'z') c -= 32;
        while (CDC_Transmit_FS(&c, 1) == USBD_BUSY) {}
      }
    }
    if (__HAL_UART_GET_FLAG(&huart3, UART_FLAG_RXNE)) {
      uint8_t c = (uint8_t)(huart3.Instance->DR & 0xFF);
      if (c >= 'A' && c <= 'Z') c += 32;
      HAL_UART_Transmit(&huart3, &c, 1, 10);
    }
    if ((int32_t)(HAL_GetTick() - next) >= 0) {
      next += 200;
      int len = snprintf(line, sizeof line, "vcp %lu\r\n", (unsigned long)vcp_sent++);
      HAL_UART_Transmit(&huart3, (uint8_t *)line, (uint16_t)len, 50);
      if (cdc_dtr) {
        len = snprintf(line, sizeof line, "tick %lu\r\n", (unsigned long)ticks_sent);
        if (CDC_Transmit_FS((uint8_t *)line, (uint16_t)len) == USBD_OK) ticks_sent++;
        HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_0);
      }
    }
  }
}

static void SystemClock_Config(void)
{
  RCC_OscInitTypeDef RCC_OscInitStruct = {0};
  RCC_ClkInitTypeDef RCC_ClkInitStruct = {0};

  __HAL_RCC_PWR_CLK_ENABLE();
  __HAL_PWR_VOLTAGESCALING_CONFIG(PWR_REGULATOR_VOLTAGE_SCALE1);
  RCC_OscInitStruct.OscillatorType = RCC_OSCILLATORTYPE_HSE;
  RCC_OscInitStruct.HSEState = RCC_HSE_BYPASS;
  RCC_OscInitStruct.PLL.PLLState = RCC_PLL_ON;
  RCC_OscInitStruct.PLL.PLLSource = RCC_PLLSOURCE_HSE;
  RCC_OscInitStruct.PLL.PLLM = 4;
  RCC_OscInitStruct.PLL.PLLN = 168;
  RCC_OscInitStruct.PLL.PLLP = RCC_PLLP_DIV2;
  RCC_OscInitStruct.PLL.PLLQ = 7;
  if (HAL_RCC_OscConfig(&RCC_OscInitStruct) != HAL_OK) Error_Handler();

  RCC_ClkInitStruct.ClockType = RCC_CLOCKTYPE_HCLK | RCC_CLOCKTYPE_SYSCLK | RCC_CLOCKTYPE_PCLK1 | RCC_CLOCKTYPE_PCLK2;
  RCC_ClkInitStruct.SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK;
  RCC_ClkInitStruct.AHBCLKDivider = RCC_SYSCLK_DIV1;
  RCC_ClkInitStruct.APB1CLKDivider = RCC_HCLK_DIV4;
  RCC_ClkInitStruct.APB2CLKDivider = RCC_HCLK_DIV2;
  if (HAL_RCC_ClockConfig(&RCC_ClkInitStruct, FLASH_LATENCY_5) != HAL_OK) Error_Handler();
}

static void MX_GPIO_Init(void)
{
  GPIO_InitTypeDef GPIO_InitStruct = {0};
  __HAL_RCC_GPIOH_CLK_ENABLE();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_GPIOD_CLK_ENABLE();
  __HAL_RCC_GPIOG_CLK_ENABLE();

  HAL_GPIO_WritePin(GPIOB, GPIO_PIN_0, GPIO_PIN_RESET);
  HAL_GPIO_WritePin(GPIOG, GPIO_PIN_6, GPIO_PIN_RESET);

  /* LD1 (green) on PB0 */
  GPIO_InitStruct.Pin = GPIO_PIN_0;
  GPIO_InitStruct.Mode = GPIO_MODE_OUTPUT_PP;
  GPIO_InitStruct.Pull = GPIO_NOPULL;
  GPIO_InitStruct.Speed = GPIO_SPEED_FREQ_LOW;
  HAL_GPIO_Init(GPIOB, &GPIO_InitStruct);

  /* USB_PowerSwitchOn: U12's EN, low (device mode) */
  GPIO_InitStruct.Pin = GPIO_PIN_6;
  HAL_GPIO_Init(GPIOG, &GPIO_InitStruct);

  /* USB_OverCurrent: U12's FAULT */
  GPIO_InitStruct.Pin = GPIO_PIN_7;
  GPIO_InitStruct.Mode = GPIO_MODE_INPUT;
  HAL_GPIO_Init(GPIOG, &GPIO_InitStruct);
}

static void MX_USART3_UART_Init(void)
{
  huart3.Instance = USART3;
  huart3.Init.BaudRate = 115200;
  huart3.Init.WordLength = UART_WORDLENGTH_8B;
  huart3.Init.StopBits = UART_STOPBITS_1;
  huart3.Init.Parity = UART_PARITY_NONE;
  huart3.Init.Mode = UART_MODE_TX_RX;
  huart3.Init.HwFlowCtl = UART_HWCONTROL_NONE;
  huart3.Init.OverSampling = UART_OVERSAMPLING_16;
  if (HAL_UART_Init(&huart3) != HAL_OK) Error_Handler();
}

void HAL_UART_MspInit(UART_HandleTypeDef *huart)
{
  GPIO_InitTypeDef GPIO_InitStruct = {0};
  if (huart->Instance == USART3) {
    __HAL_RCC_USART3_CLK_ENABLE();
    __HAL_RCC_GPIOD_CLK_ENABLE();
    /* PD8 USART3_TX (STLK_RX), PD9 USART3_RX (STLK_TX) */
    GPIO_InitStruct.Pin = GPIO_PIN_8 | GPIO_PIN_9;
    GPIO_InitStruct.Mode = GPIO_MODE_AF_PP;
    GPIO_InitStruct.Pull = GPIO_NOPULL;
    GPIO_InitStruct.Speed = GPIO_SPEED_FREQ_VERY_HIGH;
    GPIO_InitStruct.Alternate = GPIO_AF7_USART3;
    HAL_GPIO_Init(GPIOD, &GPIO_InitStruct);
  }
}

void Error_Handler(void)
{
  __disable_irq();
  for (;;) {}
}
