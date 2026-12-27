/*
 * USB CDC on the STM32F4-Discovery (MB997, STM32F407VG) through CN5, the micro-AB OTG FS
 * connector, the way STM32CubeMX generates it for the board: HSE 8 MHz (X2), PLLM 8, PLLN 336,
 * PLLP 2 to 168 MHz SYSCLK and PLLQ 7 to 48 MHz, OTG_FS device with ST's USB Device Library (CDC
 * class) and VBUS sensing on PA9 unless NO_VBUS_SENSING, HSE_MHZ for another crystal (CN5's VBUS reaches PA9 directly: MB997 schematic G-01 sheet 6).
 *
 * The program: while the PC holds DTR, "tick N" every 200 ms; bytes from the PC come back
 * upper-cased; "?" answers with the line coding and DTR the PC set. LD4 (green, PD12, active
 * high) toggles on each tick.
 */
#include "main.h"
#include "usb_device.h"
#include "usbd_cdc_if.h"
#include <stdio.h>
#include <string.h>

static void SystemClock_Config(void);
static void MX_GPIO_Init(void);

volatile uint32_t ticks_sent;

int main(void)
{
  HAL_Init();
  SystemClock_Config();
  MX_GPIO_Init();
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
    if ((int32_t)(HAL_GetTick() - next) >= 0) {
      next += 200;
      if (cdc_dtr) {
        int len = snprintf(line, sizeof line, "tick %lu\r\n", (unsigned long)ticks_sent);
        if (CDC_Transmit_FS((uint8_t *)line, (uint16_t)len) == USBD_OK) ticks_sent++;
        HAL_GPIO_TogglePin(GPIOD, GPIO_PIN_12);
      }
    }
  }
}

#ifndef HSE_MHZ
#define HSE_MHZ 8
#endif

static void SystemClock_Config(void)
{
  RCC_OscInitTypeDef RCC_OscInitStruct = {0};
  RCC_ClkInitTypeDef RCC_ClkInitStruct = {0};

  __HAL_RCC_PWR_CLK_ENABLE();
  __HAL_PWR_VOLTAGESCALING_CONFIG(PWR_REGULATOR_VOLTAGE_SCALE1);
  RCC_OscInitStruct.OscillatorType = RCC_OSCILLATORTYPE_HSE;
  RCC_OscInitStruct.HSEState = RCC_HSE_ON;
  RCC_OscInitStruct.PLL.PLLState = RCC_PLL_ON;
  RCC_OscInitStruct.PLL.PLLSource = RCC_PLLSOURCE_HSE;
  RCC_OscInitStruct.PLL.PLLM = HSE_MHZ;
  RCC_OscInitStruct.PLL.PLLN = 336;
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
  __HAL_RCC_GPIOD_CLK_ENABLE();
  /* LD4 green on PD12, off. */
  HAL_GPIO_WritePin(GPIOD, GPIO_PIN_12, GPIO_PIN_RESET);
  GPIO_InitStruct.Pin = GPIO_PIN_12;
  GPIO_InitStruct.Mode = GPIO_MODE_OUTPUT_PP;
  GPIO_InitStruct.Pull = GPIO_NOPULL;
  GPIO_InitStruct.Speed = GPIO_SPEED_FREQ_LOW;
  HAL_GPIO_Init(GPIOD, &GPIO_InitStruct);
}

void Error_Handler(void)
{
  __disable_irq();
  for (;;) {}
}
