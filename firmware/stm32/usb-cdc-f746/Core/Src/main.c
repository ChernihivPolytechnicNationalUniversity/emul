/*
 * USB CDC on the Waveshare Open746I-C's Core746I module (STM32F746IG), the way STM32CubeMX
 * generates it: HSE 8 MHz (the module's crystal), PLL to 200 MHz SYSCLK with over-drive, OTG_FS
 * device on the module's micro-USB (PA11/PA12) with ST's USB Device Library (CDC class).
 *
 * At 200 MHz the main PLL's VCO is 400 MHz, and no PLLQ divides that to 48 MHz (PLLQ 8 gives
 * 50 MHz): CubeMX's clock tree then takes the 48 MHz clock from PLLSAI's P output through the
 * CK48MSEL mux (RM0385 §5.3.25): 2 MHz × PLLSAIN 192 = 384 MHz, / PLLSAIP 8 = 48 MHz.
 *
 * The program, as firmware/stm32/usb-cdc on the Black Pill: while the PC holds DTR, "tick N"
 * every 200 ms; bytes from the PC come back upper-cased; "?" answers with the line coding and
 * DTR the PC set. LED1 (PB6, active high behind JMP3) toggles on each tick.
 *
 * USB_CLOCK selects the 48 MHz clock (tests/sim/usb-otgfs-f746.test.ts):
 *   0  PLLSAI P, PLLSAIN 192, PLLSAIP 8: 48.000 MHz
 *   1  CK48MSEL left at its reset value, PLLQ: 400 MHz / 8 = 50 MHz (+4.2 %)
 *   2  PLLSAI P with PLLSAIN 168: 336 MHz / 8 = 42 MHz (-12.5 %)
 * VBUS_SENSING turns the core's VBUS sensing on: it then needs PA9 at the cable's 5 V, which on
 * the module takes the OTG JMP's VBUS cap (empty as shipped).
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
        HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_6);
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
  RCC_OscInitStruct.PLL.PLLM = 4;
  RCC_OscInitStruct.PLL.PLLN = 200;
  RCC_OscInitStruct.PLL.PLLP = RCC_PLLP_DIV2;
  RCC_OscInitStruct.PLL.PLLQ = 8;
  if (HAL_RCC_OscConfig(&RCC_OscInitStruct) != HAL_OK) Error_Handler();
  if (HAL_PWREx_EnableOverDrive() != HAL_OK) Error_Handler();

  RCC_ClkInitStruct.ClockType = RCC_CLOCKTYPE_HCLK | RCC_CLOCKTYPE_SYSCLK | RCC_CLOCKTYPE_PCLK1 | RCC_CLOCKTYPE_PCLK2;
  RCC_ClkInitStruct.SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK;
  RCC_ClkInitStruct.AHBCLKDivider = RCC_SYSCLK_DIV1;
  RCC_ClkInitStruct.APB1CLKDivider = RCC_HCLK_DIV4;
  RCC_ClkInitStruct.APB2CLKDivider = RCC_HCLK_DIV2;
  if (HAL_RCC_ClockConfig(&RCC_ClkInitStruct, FLASH_LATENCY_6) != HAL_OK) Error_Handler();

#if USB_CLOCK != 1
  RCC_PeriphCLKInitTypeDef PeriphClkInitStruct = {0};
  PeriphClkInitStruct.PeriphClockSelection = RCC_PERIPHCLK_CLK48;
#if USB_CLOCK == 2
  PeriphClkInitStruct.PLLSAI.PLLSAIN = 168;
#else
  PeriphClkInitStruct.PLLSAI.PLLSAIN = 192;
#endif
  PeriphClkInitStruct.PLLSAI.PLLSAIR = 2;
  PeriphClkInitStruct.PLLSAI.PLLSAIQ = 2;
  PeriphClkInitStruct.PLLSAI.PLLSAIP = RCC_PLLSAIP_DIV8;
  PeriphClkInitStruct.PLLSAIDivQ = 1;
  PeriphClkInitStruct.PLLSAIDivR = RCC_PLLSAIDIVR_2;
  PeriphClkInitStruct.Clk48ClockSelection = RCC_CLK48SOURCE_PLLSAIP;
  if (HAL_RCCEx_PeriphCLKConfig(&PeriphClkInitStruct) != HAL_OK) Error_Handler();
#endif
}

static void MX_GPIO_Init(void)
{
  GPIO_InitTypeDef GPIO_InitStruct = {0};
  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_GPIOH_CLK_ENABLE();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  HAL_GPIO_WritePin(GPIOB, GPIO_PIN_6, GPIO_PIN_RESET);
  GPIO_InitStruct.Pin = GPIO_PIN_6;
  GPIO_InitStruct.Mode = GPIO_MODE_OUTPUT_PP;
  GPIO_InitStruct.Pull = GPIO_NOPULL;
  GPIO_InitStruct.Speed = GPIO_SPEED_FREQ_LOW;
  HAL_GPIO_Init(GPIOB, &GPIO_InitStruct);
}

void Error_Handler(void)
{
  __disable_irq();
  for (;;) {}
}
