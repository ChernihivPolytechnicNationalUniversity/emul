import { isPicTarget, type SourceFile, type Target } from "emul-shared/source"

/**
 * What a board's project starts as: the CubeIDE layout (`Core/Inc`, `Core/Src`) around the
 * repo's own Nucleo-F429ZI HAL blink (`firmware/hal/Src/main.c`), or an Open746I-C one for the
 * F746, so the first build has something to show on the board's LEDs. An ATmega328P (the
 * Arduino Nano) starts as an Arduino sketch, built against ArduinoCore-avr (a project of .c
 * files with no .ino builds on avr-libc alone). A PIC16F62x starts as C for SDCC (a project with
 * an .asm file builds with gpasm instead).
 */
export const template = (target: Target): SourceFile[] =>
  isPicTarget(target)
    ? [{ path: "main.c", content: PIC_MAIN_C }]
    : target === "atmega328p"
    ? [{ path: "Blink.ino", content: NANO_SKETCH }]
    : target === "esp8266ex"
    ? [{ path: "Blink.ino", content: ESP8266_SKETCH }]
    : target === "rp2350a"
    ? [{ path: "Blink.ino", content: PICO_SKETCH }]
    : target === "stm32f446re"
    ? [
        { path: "Core/Inc/main.h", content: MAIN_H },
        { path: "Core/Src/main.c", content: NUCLEO_64_MAIN_C },
      ]
    : target === "stm32l476rg"
    ? [
        { path: "Core/Inc/main.h", content: L4_MAIN_H },
        { path: "Core/Src/main.c", content: L4_MAIN_C },
      ]
    : target === "stm32f746ig" || target === "stm32f767zi"
    ? [
        { path: "Core/Inc/main.h", content: F7_MAIN_H },
        { path: "Core/Src/main.c", content: target === "stm32f767zi" ? F767_MAIN_C : F7_MAIN_C },
      ]
    : target === "stm32f407vg"
    ? [
        { path: "Core/Inc/main.h", content: MAIN_H },
        { path: "Core/Src/main.c", content: DISCOVERY_MAIN_C },
      ]
    : target === "stm32f407zg"
    ? [
        { path: "Core/Inc/main.h", content: MAIN_H },
        { path: "Core/Src/main.c", content: E407_MAIN_C },
      ]
    : target === "stm32f405rg"
    ? [
        { path: "Core/Inc/main.h", content: MAIN_H },
        { path: "Core/Src/main.c", content: H405_MAIN_C },
      ]
    : target === "stm32f411ce" || target === "stm32f401cc" || target === "stm32f401ce"
    ? [
        { path: "Core/Inc/main.h", content: MAIN_H },
        { path: "Core/Src/main.c", content: target === "stm32f411ce" ? BLACKPILL_MAIN_C : BLACKPILL_F401_MAIN_C },
      ]
    : [
        { path: "Core/Inc/main.h", content: MAIN_H },
        { path: "Core/Src/main.c", content: MAIN_C },
      ]

/** The file the editor opens first. */
export const TEMPLATE_MAIN = "Core/Src/main.c"

const L4_MAIN_H = `#ifndef MAIN_H
#define MAIN_H

#include "stm32l4xx_hal.h"

#endif /* MAIN_H */
`

const NUCLEO_64_MAIN_C = `#include "main.h"

int main(void)
{
  HAL_Init();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOC_CLK_ENABLE();

  GPIO_InitTypeDef led = {0};
  led.Pin = GPIO_PIN_5;
  led.Mode = GPIO_MODE_OUTPUT_PP;
  HAL_GPIO_Init(GPIOA, &led);

  GPIO_InitTypeDef button = {0};
  button.Pin = GPIO_PIN_13;
  button.Mode = GPIO_MODE_INPUT;
  HAL_GPIO_Init(GPIOC, &button);

  while (1)
  {
    HAL_GPIO_TogglePin(GPIOA, GPIO_PIN_5);
    HAL_Delay(HAL_GPIO_ReadPin(GPIOC, GPIO_PIN_13) == GPIO_PIN_RESET ? 100 : 500);
  }
}
`

const L4_MAIN_C = `/* Nucleo-L476RG, 4 MHz MSI. Hold B1 to blink LD2 faster. */
${NUCLEO_64_MAIN_C}`

const MAIN_H = `#ifndef MAIN_H
#define MAIN_H

#include "stm32f4xx_hal.h"

#endif /* MAIN_H */
`

const MAIN_C = `/*
 * Nucleo-F429ZI blink on the ST HAL, exactly as STM32CubeIDE would generate it:
 * 180 MHz from HSE bypass through the PLL with over-drive, SysTick at 1 kHz.
 *
 *   LD1 (PB0, green)  toggles every 500 ms from the main loop (HAL_Delay)
 *   LD2 (PB7, blue)   toggles every 100 ms from the SysTick callback
 *   LD3 (PB14, red)   toggles on each press of the USER button (PC13, EXTI15_10)
 *
 * PA5 (D13) mirrors LD1 so the header LED example lights up too.
 */
#include "main.h"

static void SystemClock_Config(void);
static void Error_Handler(void);
static void GPIO_Init(void);

volatile uint32_t button_presses;

int main(void)
{
  HAL_Init();
  SystemClock_Config();
  GPIO_Init();

  while (1)
  {
    HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_0);
    HAL_GPIO_TogglePin(GPIOA, GPIO_PIN_5);
    HAL_Delay(500);
  }
}

static void GPIO_Init(void)
{
  GPIO_InitTypeDef gpio = {0};

  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_GPIOC_CLK_ENABLE();

  gpio.Pin = GPIO_PIN_0 | GPIO_PIN_7 | GPIO_PIN_14;
  gpio.Mode = GPIO_MODE_OUTPUT_PP;
  gpio.Pull = GPIO_NOPULL;
  gpio.Speed = GPIO_SPEED_FREQ_LOW;
  HAL_GPIO_Init(GPIOB, &gpio);

  gpio.Pin = GPIO_PIN_5;
  HAL_GPIO_Init(GPIOA, &gpio);

  gpio.Pin = GPIO_PIN_13;
  gpio.Mode = GPIO_MODE_IT_RISING;
  gpio.Pull = GPIO_NOPULL;
  HAL_GPIO_Init(GPIOC, &gpio);
  HAL_NVIC_SetPriority(EXTI15_10_IRQn, 2, 0);
  HAL_NVIC_EnableIRQ(EXTI15_10_IRQn);
}

void HAL_SYSTICK_Callback(void)
{
  static uint32_t n;
  if (++n >= 100)
  {
    n = 0;
    HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_7);
  }
}

void EXTI15_10_IRQHandler(void)
{
  HAL_GPIO_EXTI_IRQHandler(GPIO_PIN_13);
}

void HAL_GPIO_EXTI_Callback(uint16_t pin)
{
  if (pin == GPIO_PIN_13)
  {
    button_presses++;
    HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_14);
  }
}

/* The template's 180 MHz configuration for this board. */
static void SystemClock_Config(void)
{
  RCC_ClkInitTypeDef RCC_ClkInitStruct;
  RCC_OscInitTypeDef RCC_OscInitStruct;

  __HAL_RCC_PWR_CLK_ENABLE();
  __HAL_PWR_VOLTAGESCALING_CONFIG(PWR_REGULATOR_VOLTAGE_SCALE1);

  RCC_OscInitStruct.OscillatorType = RCC_OSCILLATORTYPE_HSE;
  RCC_OscInitStruct.HSEState = RCC_HSE_BYPASS;
  RCC_OscInitStruct.PLL.PLLState = RCC_PLL_ON;
  RCC_OscInitStruct.PLL.PLLSource = RCC_PLLSOURCE_HSE;
  RCC_OscInitStruct.PLL.PLLM = 8;
  RCC_OscInitStruct.PLL.PLLN = 360;
  RCC_OscInitStruct.PLL.PLLP = RCC_PLLP_DIV2;
  RCC_OscInitStruct.PLL.PLLQ = 7;
  if (HAL_RCC_OscConfig(&RCC_OscInitStruct) != HAL_OK)
  {
    Error_Handler();
  }

  if (HAL_PWREx_EnableOverDrive() != HAL_OK)
  {
    Error_Handler();
  }

  RCC_ClkInitStruct.ClockType = (RCC_CLOCKTYPE_SYSCLK | RCC_CLOCKTYPE_HCLK | RCC_CLOCKTYPE_PCLK1 | RCC_CLOCKTYPE_PCLK2);
  RCC_ClkInitStruct.SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK;
  RCC_ClkInitStruct.AHBCLKDivider = RCC_SYSCLK_DIV1;
  RCC_ClkInitStruct.APB1CLKDivider = RCC_HCLK_DIV4;
  RCC_ClkInitStruct.APB2CLKDivider = RCC_HCLK_DIV2;
  if (HAL_RCC_ClockConfig(&RCC_ClkInitStruct, FLASH_LATENCY_5) != HAL_OK)
  {
    Error_Handler();
  }
}

static void Error_Handler(void)
{
  while (1)
  {
    __asm volatile("bkpt 0xEE");
  }
}
`

const F7_MAIN_H = `#ifndef MAIN_H
#define MAIN_H

#include "stm32f7xx_hal.h"

#endif /* MAIN_H */
`

const F767_MAIN_C = `#include "main.h"

static void SystemClock_Config(void)
{
  __HAL_RCC_PWR_CLK_ENABLE();
  __HAL_PWR_VOLTAGESCALING_CONFIG(PWR_REGULATOR_VOLTAGE_SCALE1);

  RCC_OscInitTypeDef osc = {
    .OscillatorType = RCC_OSCILLATORTYPE_HSE,
    .HSEState = RCC_HSE_BYPASS,
    .PLL = {
      .PLLState = RCC_PLL_ON, .PLLSource = RCC_PLLSOURCE_HSE,
      .PLLM = 4, .PLLN = 216, .PLLP = RCC_PLLP_DIV2, .PLLQ = 9, .PLLR = 2
    }
  };
  RCC_ClkInitTypeDef clocks = {
    .ClockType = RCC_CLOCKTYPE_SYSCLK | RCC_CLOCKTYPE_HCLK | RCC_CLOCKTYPE_PCLK1 | RCC_CLOCKTYPE_PCLK2,
    .SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK,
    .AHBCLKDivider = RCC_SYSCLK_DIV1,
    .APB1CLKDivider = RCC_HCLK_DIV4,
    .APB2CLKDivider = RCC_HCLK_DIV2
  };
  if (HAL_RCC_OscConfig(&osc) != HAL_OK || HAL_PWREx_EnableOverDrive() != HAL_OK ||
      HAL_RCC_ClockConfig(&clocks, FLASH_LATENCY_7) != HAL_OK)
    while (1) {}
}

int main(void)
{
  HAL_Init();
  SystemClock_Config();
  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_GPIOC_CLK_ENABLE();
  __HAL_RCC_GPIOD_CLK_ENABLE();
  __HAL_RCC_USART3_CLK_ENABLE();

  GPIO_InitTypeDef leds = {.Pin = GPIO_PIN_0 | GPIO_PIN_7 | GPIO_PIN_14, .Mode = GPIO_MODE_OUTPUT_PP};
  GPIO_InitTypeDef button = {.Pin = GPIO_PIN_13, .Mode = GPIO_MODE_INPUT};
  GPIO_InitTypeDef tx = {.Pin = GPIO_PIN_8, .Mode = GPIO_MODE_AF_PP, .Alternate = GPIO_AF7_USART3};
  HAL_GPIO_Init(GPIOB, &leds);
  HAL_GPIO_Init(GPIOC, &button);
  HAL_GPIO_Init(GPIOD, &tx);

  UART_HandleTypeDef vcp = {
    .Instance = USART3,
    .Init = {
      .BaudRate = 115200, .WordLength = UART_WORDLENGTH_8B,
      .StopBits = UART_STOPBITS_1, .Parity = UART_PARITY_NONE, .Mode = UART_MODE_TX
    }
  };
  if (HAL_UART_Init(&vcp) != HAL_OK)
    while (1) {}

  const uint16_t pins[] = {GPIO_PIN_0, GPIO_PIN_7, GPIO_PIN_14};
  uint8_t line[] = "LD1\\r\\n";
  while (1)
  {
    for (unsigned i = 0; i < sizeof pins / sizeof pins[0]; i++)
    {
      HAL_GPIO_WritePin(GPIOB, pins[i], GPIO_PIN_SET);
      line[2] = '1' + i;
      HAL_UART_Transmit(&vcp, line, sizeof line - 1, HAL_MAX_DELAY);
      uint32_t start = HAL_GetTick();
      while (HAL_GetTick() - start < (HAL_GPIO_ReadPin(GPIOC, GPIO_PIN_13) == GPIO_PIN_SET ? 100U : 500U))
        __WFI();
      HAL_GPIO_WritePin(GPIOB, pins[i], GPIO_PIN_RESET);
    }
  }
}
`

const F7_MAIN_C = `/*
 * Open746I-C blink on the ST HAL: the core stays on the 16 MHz HSI, SysTick at 1 kHz.
 *
 *   LED1 (PB6)  toggles every 500 ms from the main loop (HAL_Delay)
 *   LED2 (PB7)  toggles every 100 ms from the SysTick callback
 */
#include "main.h"

static void GPIO_Init(void);

int main(void)
{
  HAL_Init();
  GPIO_Init();

  while (1)
  {
    HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_6);
    HAL_Delay(500);
  }
}

static void GPIO_Init(void)
{
  GPIO_InitTypeDef gpio = {0};

  __HAL_RCC_GPIOB_CLK_ENABLE();

  gpio.Pin = GPIO_PIN_6 | GPIO_PIN_7;
  gpio.Mode = GPIO_MODE_OUTPUT_PP;
  gpio.Pull = GPIO_NOPULL;
  gpio.Speed = GPIO_SPEED_FREQ_LOW;
  HAL_GPIO_Init(GPIOB, &gpio);
}

void HAL_SYSTICK_Callback(void)
{
  static uint32_t n;
  if (++n >= 100)
  {
    n = 0;
    HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_7);
  }
}
`

/** F407/F405 at 168 MHz from an 8 MHz HSE crystal: PLLM 8, PLLN 336, PLLP 2, PLLQ 7; VOS scale 1, 5 WS (RM0090 Table 11). */
const F40X_CLOCK = `static void SystemClock_Config(void)
{
  RCC_OscInitTypeDef osc = {0};
  RCC_ClkInitTypeDef clk = {0};

  __HAL_RCC_PWR_CLK_ENABLE();
  __HAL_PWR_VOLTAGESCALING_CONFIG(PWR_REGULATOR_VOLTAGE_SCALE1);

  osc.OscillatorType = RCC_OSCILLATORTYPE_HSE;
  osc.HSEState = RCC_HSE_ON;
  osc.PLL.PLLState = RCC_PLL_ON;
  osc.PLL.PLLSource = RCC_PLLSOURCE_HSE;
  osc.PLL.PLLM = 8;
  osc.PLL.PLLN = 336;
  osc.PLL.PLLP = RCC_PLLP_DIV2;
  osc.PLL.PLLQ = 7;
  if (HAL_RCC_OscConfig(&osc) != HAL_OK) Error_Handler();

  clk.ClockType = RCC_CLOCKTYPE_HCLK | RCC_CLOCKTYPE_SYSCLK | RCC_CLOCKTYPE_PCLK1 | RCC_CLOCKTYPE_PCLK2;
  clk.SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK;
  clk.AHBCLKDivider = RCC_SYSCLK_DIV1;
  clk.APB1CLKDivider = RCC_HCLK_DIV4;
  clk.APB2CLKDivider = RCC_HCLK_DIV2;
  if (HAL_RCC_ClockConfig(&clk, FLASH_LATENCY_5) != HAL_OK) Error_Handler();
}

void Error_Handler(void)
{
  __disable_irq();
  while (1)
  {
    __asm volatile("bkpt 0xEE");
  }
}
`

const E407_MAIN_C = `/* Olimex STM32-E407: 168 MHz from the 12 MHz crystal. LED blinks; hold WKUP to blink faster. */
#include "main.h"

void Error_Handler(void);
static void SystemClock_Config(void);

int main(void)
{
  HAL_Init();
  SystemClock_Config();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOC_CLK_ENABLE();

  GPIO_InitTypeDef led = {0};
  led.Pin = GPIO_PIN_13;
  led.Mode = GPIO_MODE_OUTPUT_PP;
  HAL_GPIO_Init(GPIOC, &led);

  GPIO_InitTypeDef button = {0};
  button.Pin = GPIO_PIN_0;
  button.Mode = GPIO_MODE_INPUT;
  HAL_GPIO_Init(GPIOA, &button);

  while (1)
  {
    HAL_GPIO_TogglePin(GPIOC, GPIO_PIN_13);
    HAL_Delay(HAL_GPIO_ReadPin(GPIOA, GPIO_PIN_0) == GPIO_PIN_SET ? 100 : 500);
  }
}

${F40X_CLOCK.replace("PLLM = 8", "PLLM = 12")}`

const DISCOVERY_MAIN_C = `/*
 * STM32F4-Discovery (MB997) on the ST HAL: 168 MHz from the 8 MHz crystal X2, SysTick at 1 kHz.
 *
 *   LD4 green (PD12), LD3 orange (PD13), LD5 red (PD14), LD6 blue (PD15): one lit at a time,
 *   stepping every 150 ms around the board
 *   B1 USER (PA0, high when pressed): each press reverses the direction (EXTI0, rising edge)
 */
#include "main.h"

void Error_Handler(void);
static void SystemClock_Config(void);
static void GPIO_Init(void);

static const uint16_t leds[] = {GPIO_PIN_12, GPIO_PIN_13, GPIO_PIN_14, GPIO_PIN_15};
static volatile int step = 1;

int main(void)
{
  int i = 0;

  HAL_Init();
  SystemClock_Config();
  GPIO_Init();

  while (1)
  {
    HAL_GPIO_WritePin(GPIOD, GPIO_PIN_12 | GPIO_PIN_13 | GPIO_PIN_14 | GPIO_PIN_15, GPIO_PIN_RESET);
    HAL_GPIO_WritePin(GPIOD, leds[i], GPIO_PIN_SET);
    HAL_Delay(150);
    i = (i + step + 4) % 4;
  }
}

static void GPIO_Init(void)
{
  GPIO_InitTypeDef gpio = {0};

  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOD_CLK_ENABLE();

  gpio.Pin = GPIO_PIN_12 | GPIO_PIN_13 | GPIO_PIN_14 | GPIO_PIN_15;
  gpio.Mode = GPIO_MODE_OUTPUT_PP;
  gpio.Pull = GPIO_NOPULL;
  gpio.Speed = GPIO_SPEED_FREQ_LOW;
  HAL_GPIO_Init(GPIOD, &gpio);

  gpio.Pin = GPIO_PIN_0;
  gpio.Mode = GPIO_MODE_IT_RISING;
  gpio.Pull = GPIO_NOPULL;
  HAL_GPIO_Init(GPIOA, &gpio);
  HAL_NVIC_SetPriority(EXTI0_IRQn, 2, 0);
  HAL_NVIC_EnableIRQ(EXTI0_IRQn);
}

void EXTI0_IRQHandler(void)
{
  HAL_GPIO_EXTI_IRQHandler(GPIO_PIN_0);
}

void HAL_GPIO_EXTI_Callback(uint16_t pin)
{
  static uint32_t last;
  // B1 has no debounce capacitor (C38 not fitted): ignore edges within 50 ms of the last one.
  if (pin == GPIO_PIN_0 && HAL_GetTick() - last > 50)
  {
    last = HAL_GetTick();
    step = -step;
  }
}

${F40X_CLOCK}`

const H405_MAIN_C = `/*
 * Olimex STM32-H405 (Rev. C) on the ST HAL: 168 MHz from the 8 MHz crystal Q1, SysTick at 1 kHz.
 *
 *   STAT LED (PC12, lit when low): blinks every 500 ms, every 100 ms while BUT is held
 *   BUT (PA0, 10 kOhm pull-up, low when pressed)
 */
#include "main.h"

void Error_Handler(void);
static void SystemClock_Config(void);
static void GPIO_Init(void);

int main(void)
{
  HAL_Init();
  SystemClock_Config();
  GPIO_Init();

  while (1)
  {
    HAL_GPIO_TogglePin(GPIOC, GPIO_PIN_12);
    HAL_Delay(HAL_GPIO_ReadPin(GPIOA, GPIO_PIN_0) == GPIO_PIN_RESET ? 100 : 500);
  }
}

static void GPIO_Init(void)
{
  GPIO_InitTypeDef gpio = {0};

  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOC_CLK_ENABLE();

  HAL_GPIO_WritePin(GPIOC, GPIO_PIN_12, GPIO_PIN_SET);
  gpio.Pin = GPIO_PIN_12;
  gpio.Mode = GPIO_MODE_OUTPUT_PP;
  gpio.Pull = GPIO_NOPULL;
  gpio.Speed = GPIO_SPEED_FREQ_LOW;
  HAL_GPIO_Init(GPIOC, &gpio);

  gpio.Pin = GPIO_PIN_0;
  gpio.Mode = GPIO_MODE_INPUT;
  gpio.Pull = GPIO_NOPULL;
  HAL_GPIO_Init(GPIOA, &gpio);
}

${F40X_CLOCK}`

const BLACKPILL_MAIN_C = `/*
 * WeAct Black Pill (STM32F411CEU6) on the ST HAL: 100 MHz from the 25 MHz crystal through the PLL,
 * SysTick at 1 kHz.
 *
 *   C13 LED (PC13, blue, lit when low): blinks every 500 ms, every 100 ms while KEY is held
 *   KEY (PA0, to GND when pressed): read with the internal pull-up
 */
#include "main.h"

void Error_Handler(void);
static void SystemClock_Config(void);
static void GPIO_Init(void);

int main(void)
{
  HAL_Init();
  SystemClock_Config();
  GPIO_Init();

  while (1)
  {
    HAL_GPIO_TogglePin(GPIOC, GPIO_PIN_13);
    HAL_Delay(HAL_GPIO_ReadPin(GPIOA, GPIO_PIN_0) == GPIO_PIN_RESET ? 100 : 500);
  }
}

static void GPIO_Init(void)
{
  GPIO_InitTypeDef gpio = {0};

  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOC_CLK_ENABLE();

  HAL_GPIO_WritePin(GPIOC, GPIO_PIN_13, GPIO_PIN_SET);
  gpio.Pin = GPIO_PIN_13;
  gpio.Mode = GPIO_MODE_OUTPUT_PP;
  gpio.Pull = GPIO_NOPULL;
  gpio.Speed = GPIO_SPEED_FREQ_LOW;
  HAL_GPIO_Init(GPIOC, &gpio);

  gpio.Pin = GPIO_PIN_0;
  gpio.Mode = GPIO_MODE_INPUT;
  gpio.Pull = GPIO_PULLUP;
  HAL_GPIO_Init(GPIOA, &gpio);
}

static void SystemClock_Config(void)
{
  RCC_OscInitTypeDef osc = {0};
  RCC_ClkInitTypeDef clk = {0};

  __HAL_RCC_PWR_CLK_ENABLE();
  __HAL_PWR_VOLTAGESCALING_CONFIG(PWR_REGULATOR_VOLTAGE_SCALE1);

  osc.OscillatorType = RCC_OSCILLATORTYPE_HSE;
  osc.HSEState = RCC_HSE_ON;
  osc.PLL.PLLState = RCC_PLL_ON;
  osc.PLL.PLLSource = RCC_PLLSOURCE_HSE;
  osc.PLL.PLLM = 25;
  osc.PLL.PLLN = 200;
  osc.PLL.PLLP = RCC_PLLP_DIV2;
  osc.PLL.PLLQ = 4;
  if (HAL_RCC_OscConfig(&osc) != HAL_OK) Error_Handler();

  clk.ClockType = RCC_CLOCKTYPE_HCLK | RCC_CLOCKTYPE_SYSCLK | RCC_CLOCKTYPE_PCLK1 | RCC_CLOCKTYPE_PCLK2;
  clk.SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK;
  clk.AHBCLKDivider = RCC_SYSCLK_DIV1;
  clk.APB1CLKDivider = RCC_HCLK_DIV2;
  clk.APB2CLKDivider = RCC_HCLK_DIV1;
  if (HAL_RCC_ClockConfig(&clk, FLASH_LATENCY_3) != HAL_OK) Error_Handler();
}

void Error_Handler(void)
{
  __disable_irq();
  while (1)
  {
    __asm volatile("bkpt 0xEE");
  }
}
`

const BLACKPILL_F401_MAIN_C = `/*
 * WeAct Black Pill (STM32F401CCU6 / STM32F401CEU6) on the ST HAL: 84 MHz from the 25 MHz crystal through the PLL
 * (WeAct's own F401 examples: M 25, N 336, P 4, Q 7 for 48 MHz USB), voltage scale 2, SysTick at 1 kHz.
 *
 *   C13 LED (PC13, blue, lit when low): blinks every 500 ms, every 100 ms while KEY is held
 *   KEY (PA0, to GND when pressed): read with the internal pull-up
 */
#include "main.h"

void Error_Handler(void);
static void SystemClock_Config(void);
static void GPIO_Init(void);

int main(void)
{
  HAL_Init();
  SystemClock_Config();
  GPIO_Init();

  while (1)
  {
    HAL_GPIO_TogglePin(GPIOC, GPIO_PIN_13);
    HAL_Delay(HAL_GPIO_ReadPin(GPIOA, GPIO_PIN_0) == GPIO_PIN_RESET ? 100 : 500);
  }
}

static void GPIO_Init(void)
{
  GPIO_InitTypeDef gpio = {0};

  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOC_CLK_ENABLE();

  HAL_GPIO_WritePin(GPIOC, GPIO_PIN_13, GPIO_PIN_SET);
  gpio.Pin = GPIO_PIN_13;
  gpio.Mode = GPIO_MODE_OUTPUT_PP;
  gpio.Pull = GPIO_NOPULL;
  gpio.Speed = GPIO_SPEED_FREQ_LOW;
  HAL_GPIO_Init(GPIOC, &gpio);

  gpio.Pin = GPIO_PIN_0;
  gpio.Mode = GPIO_MODE_INPUT;
  gpio.Pull = GPIO_PULLUP;
  HAL_GPIO_Init(GPIOA, &gpio);
}

static void SystemClock_Config(void)
{
  RCC_OscInitTypeDef osc = {0};
  RCC_ClkInitTypeDef clk = {0};

  __HAL_RCC_PWR_CLK_ENABLE();
  __HAL_PWR_VOLTAGESCALING_CONFIG(PWR_REGULATOR_VOLTAGE_SCALE2);

  osc.OscillatorType = RCC_OSCILLATORTYPE_HSE;
  osc.HSEState = RCC_HSE_ON;
  osc.PLL.PLLState = RCC_PLL_ON;
  osc.PLL.PLLSource = RCC_PLLSOURCE_HSE;
  osc.PLL.PLLM = 25;
  osc.PLL.PLLN = 336;
  osc.PLL.PLLP = RCC_PLLP_DIV4;
  osc.PLL.PLLQ = 7;
  if (HAL_RCC_OscConfig(&osc) != HAL_OK) Error_Handler();

  clk.ClockType = RCC_CLOCKTYPE_HCLK | RCC_CLOCKTYPE_SYSCLK | RCC_CLOCKTYPE_PCLK1 | RCC_CLOCKTYPE_PCLK2;
  clk.SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK;
  clk.AHBCLKDivider = RCC_SYSCLK_DIV1;
  clk.APB1CLKDivider = RCC_HCLK_DIV2;
  clk.APB2CLKDivider = RCC_HCLK_DIV1;
  if (HAL_RCC_ClockConfig(&clk, FLASH_LATENCY_2) != HAL_OK) Error_Handler();
}

void Error_Handler(void)
{
  __disable_irq();
  while (1)
  {
    __asm volatile("bkpt 0xEE");
  }
}
`

const PICO_SKETCH = `// The LED blinks and the USB serial port counts the seconds.

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(115200);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
  Serial.println(millis() / 1000);
}
`

const ESP8266_SKETCH = `// NodeMCU: the blue LED blinks and a web page on the board switches it.
//
//   LED (D4)      blinks every 500 ms until the page takes over; it lights on LOW
//   USB serial    115200 baud: the board's address once it has joined the Wi-Fi
//   Browser tab   opens the page by itself

#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>

const char *WIFI_NAME = "emul";
const char *WIFI_PASSWORD = "";

ESP8266WebServer server(80);
bool blinking = true;
bool on = false;
unsigned long last;

void showPage() {
  String page = "<h1>NodeMCU</h1><p>The LED is ";
  page += blinking ? "blinking" : on ? "on" : "off";
  page += "</p><p><a href='/on'>On</a> <a href='/off'>Off</a> <a href='/blink'>Blink</a></p>";
  server.send(200, "text/html", page);
}

void setLed(bool lit) {
  on = lit;
  digitalWrite(LED_BUILTIN, on ? LOW : HIGH);
}

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  setLed(false);
  if (LED_BUILTIN != 1) {
    Serial.begin(115200);
    Serial.println();
  }

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) delay(100);
  if (LED_BUILTIN != 1) {
    Serial.print("Open http://");
    Serial.println(WiFi.localIP());
  }

  server.on("/", showPage);
  server.on("/on", []() { blinking = false; setLed(true); showPage(); });
  server.on("/off", []() { blinking = false; setLed(false); showPage(); });
  server.on("/blink", []() { blinking = true; showPage(); });
  server.begin();
}

void loop() {
  server.handleClient();
  if (blinking && millis() - last >= 500) {
    last = millis();
    setLed(!on);
  }
}
`

const NANO_SKETCH = `// Arduino: L blinks, the USB serial counts the seconds and echoes what you type.
//
//   L (D13)       toggles every 500 ms
//   USB serial    9600 baud: "tick N" every second, and whatever arrives comes back upper-cased
//                 (wire a serial terminal to the TX/RX pins by the USB connector)

unsigned long last;
unsigned ticks;

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  if (millis() - last >= 500) {
    last += 500;
    digitalWrite(LED_BUILTIN, !digitalRead(LED_BUILTIN));
    if (digitalRead(LED_BUILTIN)) {
      Serial.print("tick ");
      Serial.println(ticks++);
    }
  }
  while (Serial.available()) Serial.write(toupper(Serial.read()));
}
`

const PIC_MAIN_C = `/*
 * PIC16F62x on the internal 4 MHz oscillator (SDCC): an LED on RB3 toggled every 0.5 s by
 * Timer1, "tick N" a second on the USART at 9600 baud (RB2/TX, RB1/RX), every received letter
 * echoed upper-cased. Wire an LED through 220 R from RB3 to VSS, 10k from MCLR (RA5) to VDD,
 * and a serial terminal on RB1/RB2.
 *
 * pic14regs.h brings the chip's registers by the target the build names (-p16f628a ...).
 * SDCC does not clear static variables at start-up and RAM powers up random: set them in main.
 */
#include <pic14regs.h>
#include <stdint.h>

/* Configuration word at 2007h: internal oscillator with RA6/RA7 as I/O, no watchdog,
   power-up timer on, MCLR as reset, no brown-out, no low-voltage programming. */
static __code uint16_t __at(_CONFIG) config = _FOSC_INTOSCIO & _WDT_OFF & _PWRTE_ON & _MCLRE_ON & _BOREN_OFF & _LVP_OFF;

#define RELOAD (65536u - 62500u) /* 0.5 s at 1 MHz / 8 */

static volatile uint8_t halves;
static volatile uint8_t rx_byte;
static volatile uint8_t rx_ready;

void isr(void) __interrupt {
  if (TMR1IF) {
    TMR1ON = 0;
    TMR1H = RELOAD >> 8;
    TMR1L = RELOAD & 0xff;
    TMR1ON = 1;
    TMR1IF = 0;
    RB3 = !RB3;
    halves++;
  }
  if (RCIF) {
    rx_byte = RCREG;
    rx_ready = 1;
  }
}

static void put(char c) {
  while (!TXIF)
    ;
  TXREG = c;
}

static void put_num(uint16_t n) {
  char digits[5];
  uint8_t i = 0;
  do {
    digits[i++] = (char)('0' + n % 10);
    n /= 10;
  } while (n);
  while (i) put(digits[--i]);
}

void main(void) {
  uint16_t ticks = 0;
  halves = 0;
  rx_ready = 0;
  CMCON = 0x07; /* comparators off: PORTA digital */
  TRISB = 0xf7; /* RB3 out; RB1/RB2 stay inputs for the USART */
  PORTB = 0;
  SPBRG = 25;   /* 9615 baud at 4 MHz with BRGH */
  TXSTA = 0x24; /* TXEN, BRGH */
  RCSTA = 0x90; /* SPEN, CREN */
  TMR1H = RELOAD >> 8;
  TMR1L = RELOAD & 0xff;
  T1CON = 0x31; /* 1:8, FOSC/4, on */
  TMR1IE = 1;
  RCIE = 1;
  PEIE = 1;
  GIE = 1;
  for (;;) {
    if (halves >= 2) {
      halves -= 2;
      put('t'); put('i'); put('c'); put('k'); put(' ');
      put_num(ticks++);
      put('\\r'); put('\\n');
    }
    if (rx_ready) {
      uint8_t c = rx_byte;
      rx_ready = 0;
      if (c >= 'a' && c <= 'z') c -= 'a' - 'A';
      put((char)c);
    }
  }
}
`
