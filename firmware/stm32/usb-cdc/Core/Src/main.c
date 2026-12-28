/*
 * USB CDC on a WeAct Black Pill F411, the way STM32CubeMX generates it: HSE 25 MHz, PLL to
 * 96 MHz SYSCLK and 48 MHz on PLLQ, OTG_FS device with ST's USB Device Library (CDC class).
 *
 * The program: while the PC holds DTR, "tick N" every 200 ms; bytes from the PC come back
 * upper-cased; "?" answers with the line coding and DTR the PC set. PC13 (the blue LED, active
 * low) toggles on each tick.
 *
 * USB_CLOCK selects the PLL (tests/chips/usb-otgfs.test.ts builds three):
 *   0  96 MHz, PLLQ 4: 48.000 MHz
 *   1  100 MHz, PLLN 200, PLLQ 4: 50 MHz (+4.2 %, the classic F411-at-100-MHz mistake)
 *   3  84 MHz, PLLN 336, PLLP 4, PLLQ 7: 48.000 MHz, for the F401
 *   2  PLLM 25, PLLN 194, PLLP 2, PLLQ 4: 97 MHz SYSCLK, 48.5 MHz (+1.04 %)
 */
#include "main.h"
#include "usb_device.h"
#include "usbd_cdc_if.h"
#include <stdio.h>
#include <string.h>

#ifndef USB_CLOCK
#define USB_CLOCK 0
#endif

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
        HAL_GPIO_TogglePin(GPIOC, GPIO_PIN_13);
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
  RCC_OscInitStruct.HSEState = RCC_HSE_ON;
  RCC_OscInitStruct.PLL.PLLState = RCC_PLL_ON;
  RCC_OscInitStruct.PLL.PLLSource = RCC_PLLSOURCE_HSE;
  RCC_OscInitStruct.PLL.PLLM = 25;
#if USB_CLOCK == 1
  RCC_OscInitStruct.PLL.PLLN = 200;
#elif USB_CLOCK == 2
  RCC_OscInitStruct.PLL.PLLN = 194;
#elif USB_CLOCK == 3
  RCC_OscInitStruct.PLL.PLLN = 336;
#else
  RCC_OscInitStruct.PLL.PLLN = 192;
#endif
#if USB_CLOCK == 3
  RCC_OscInitStruct.PLL.PLLP = RCC_PLLP_DIV4;
  RCC_OscInitStruct.PLL.PLLQ = 7;
#else
  RCC_OscInitStruct.PLL.PLLP = RCC_PLLP_DIV2;
  RCC_OscInitStruct.PLL.PLLQ = 4;
#endif
  if (HAL_RCC_OscConfig(&RCC_OscInitStruct) != HAL_OK) Error_Handler();

  RCC_ClkInitStruct.ClockType = RCC_CLOCKTYPE_HCLK | RCC_CLOCKTYPE_SYSCLK | RCC_CLOCKTYPE_PCLK1 | RCC_CLOCKTYPE_PCLK2;
  RCC_ClkInitStruct.SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK;
  RCC_ClkInitStruct.AHBCLKDivider = RCC_SYSCLK_DIV1;
  RCC_ClkInitStruct.APB1CLKDivider = RCC_HCLK_DIV2;
  RCC_ClkInitStruct.APB2CLKDivider = RCC_HCLK_DIV1;
  if (HAL_RCC_ClockConfig(&RCC_ClkInitStruct, FLASH_LATENCY_3) != HAL_OK) Error_Handler();
}

static void MX_GPIO_Init(void)
{
  GPIO_InitTypeDef GPIO_InitStruct = {0};
  __HAL_RCC_GPIOC_CLK_ENABLE();
  __HAL_RCC_GPIOH_CLK_ENABLE();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  HAL_GPIO_WritePin(GPIOC, GPIO_PIN_13, GPIO_PIN_SET);
  GPIO_InitStruct.Pin = GPIO_PIN_13;
  GPIO_InitStruct.Mode = GPIO_MODE_OUTPUT_PP;
  GPIO_InitStruct.Pull = GPIO_NOPULL;
  GPIO_InitStruct.Speed = GPIO_SPEED_FREQ_LOW;
  HAL_GPIO_Init(GPIOC, &GPIO_InitStruct);
}

void Error_Handler(void)
{
  __disable_irq();
  for (;;) {}
}
