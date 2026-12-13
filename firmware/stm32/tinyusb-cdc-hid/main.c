/*
 * TinyUSB on a WeAct Black Pill F411 (HSE 25 MHz, 96 MHz SYSCLK, 48 MHz on PLLQ): a composite
 * CDC port and HID keyboard, the DWC2 driver TinyUSB has for the OTG FS core instead of ST's
 * PCD and device library.
 *
 *   CDC       while the PC holds DTR, "tick N" every 200 ms; bytes come back upper-cased;
 *             "?" answers with the line coding and DTR; "!" types "hi" on the keyboard
 *   keyboard  the KEY button (PA0, to ground) types "hi" too; the PC's Caps Lock LED is the
 *             blue LED (PC13, active low) and is told on the CDC port as "caps 1" / "caps 0"
 */
#include "stm32f4xx_hal.h"
#include "tusb.h"
#include "usb_descriptors.h"
#include <stdio.h>
#include <string.h>

static void clock_init(void);
static void gpio_init(void);

void Error_Handler(void) {
  __disable_irq();
  for (;;) {}
}

void OTG_FS_IRQHandler(void) {
  tud_int_handler(0);
}

uint32_t tusb_time_millis_api(void) {
  return HAL_GetTick();
}

volatile uint32_t ticks_sent;
volatile uint8_t caps_lock;

/** Keys still to type, one press and one release each. */
static char const *typing;
static bool key_down;

static void cdc_print(char const *s) {
  uint32_t n = (uint32_t)strlen(s);
  while (n) {
    uint32_t w = tud_cdc_write(s, n);
    s += w;
    n -= w;
    tud_task();
    if (!tud_cdc_connected()) return;
  }
  tud_cdc_write_flush();
}

static void type_next(void) {
  if (!typing || !tud_hid_ready()) return;
  if (key_down) {
    tud_hid_keyboard_report(REPORT_ID_KEYBOARD, 0, NULL);
    key_down = false;
    if (!*++typing) typing = NULL;
    return;
  }
  uint8_t keys[6] = {0};
  char c = *typing;
  if (c >= 'a' && c <= 'z') keys[0] = (uint8_t)(HID_KEY_A + (c - 'a'));
  tud_hid_keyboard_report(REPORT_ID_KEYBOARD, 0, keys);
  key_down = true;
}

int main(void) {
  HAL_Init();
  clock_init();
  gpio_init();

  tusb_rhport_init_t dev = { .role = TUSB_ROLE_DEVICE, .speed = TUSB_SPEED_AUTO };
  tusb_init(0, &dev);

  uint32_t next = HAL_GetTick() + 200;
  bool was_pressed = false;
  char line[64];
  for (;;) {
    tud_task();

    while (tud_cdc_available()) {
      uint8_t c = (uint8_t)tud_cdc_read_char();
      if (c == '?') {
        cdc_line_coding_t coding;
        tud_cdc_get_line_coding(&coding);
        snprintf(line, sizeof line, "baud %lu dtr %u rts %u\r\n", (unsigned long)coding.bit_rate, (tud_cdc_get_line_state() & 1) != 0, (tud_cdc_get_line_state() & 2) != 0);
        cdc_print(line);
      } else if (c == '!') {
        if (!typing) typing = "hi";
      } else {
        if (c >= 'a' && c <= 'z') c -= 32;
        tud_cdc_write_char((char)c);
        tud_cdc_write_flush();
      }
    }

    bool pressed = HAL_GPIO_ReadPin(GPIOA, GPIO_PIN_0) == GPIO_PIN_RESET;
    if (pressed && !was_pressed && !typing) typing = "hi";
    was_pressed = pressed;
    type_next();

    if ((int32_t)(HAL_GetTick() - next) >= 0) {
      next += 200;
      if (tud_cdc_connected()) {
        snprintf(line, sizeof line, "tick %lu\r\n", (unsigned long)ticks_sent++);
        cdc_print(line);
      }
    }
  }
}

// --- TinyUSB callbacks -------------------------------------------------------------------------

uint16_t tud_hid_get_report_cb(uint8_t instance, uint8_t report_id, hid_report_type_t report_type, uint8_t *buffer, uint16_t reqlen) {
  (void)instance; (void)report_id; (void)report_type; (void)buffer; (void)reqlen;
  return 0;
}

/** The PC's LED output report: Num Lock bit 0, Caps Lock bit 1, Scroll Lock bit 2. */
void tud_hid_set_report_cb(uint8_t instance, uint8_t report_id, hid_report_type_t report_type, uint8_t const *buffer, uint16_t bufsize) {
  (void)instance;
  if (report_type != HID_REPORT_TYPE_OUTPUT || report_id != REPORT_ID_KEYBOARD || bufsize < 1) return;
  uint8_t caps = (buffer[0] & KEYBOARD_LED_CAPSLOCK) != 0;
  HAL_GPIO_WritePin(GPIOC, GPIO_PIN_13, caps ? GPIO_PIN_RESET : GPIO_PIN_SET);
  if (caps != caps_lock) {
    caps_lock = caps;
    if (tud_cdc_connected()) cdc_print(caps ? "caps 1\r\n" : "caps 0\r\n");
  }
}

// --- the board -----------------------------------------------------------------------------------

static void clock_init(void) {
  RCC_OscInitTypeDef osc = {0};
  RCC_ClkInitTypeDef clk = {0};
  __HAL_RCC_PWR_CLK_ENABLE();
  __HAL_PWR_VOLTAGESCALING_CONFIG(PWR_REGULATOR_VOLTAGE_SCALE1);
  osc.OscillatorType = RCC_OSCILLATORTYPE_HSE;
  osc.HSEState = RCC_HSE_ON;
  osc.PLL.PLLState = RCC_PLL_ON;
  osc.PLL.PLLSource = RCC_PLLSOURCE_HSE;
  osc.PLL.PLLM = 25;
  osc.PLL.PLLN = 192;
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

static void gpio_init(void) {
  GPIO_InitTypeDef g = {0};
  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOC_CLK_ENABLE();
  HAL_GPIO_WritePin(GPIOC, GPIO_PIN_13, GPIO_PIN_SET);
  g.Pin = GPIO_PIN_13;
  g.Mode = GPIO_MODE_OUTPUT_PP;
  HAL_GPIO_Init(GPIOC, &g);
  g.Pin = GPIO_PIN_0;
  g.Mode = GPIO_MODE_INPUT;
  g.Pull = GPIO_PULLUP;
  HAL_GPIO_Init(GPIOA, &g);
  // DM/DP in AF10; VBUS sensing is off (TinyUSB's default), PA9 stays free.
  g.Pin = GPIO_PIN_11 | GPIO_PIN_12;
  g.Mode = GPIO_MODE_AF_PP;
  g.Pull = GPIO_NOPULL;
  g.Speed = GPIO_SPEED_FREQ_VERY_HIGH;
  g.Alternate = GPIO_AF10_OTG_FS;
  HAL_GPIO_Init(GPIOA, &g);
  __HAL_RCC_USB_OTG_FS_CLK_ENABLE();
  HAL_NVIC_SetPriority(OTG_FS_IRQn, 5, 0);
  HAL_NVIC_EnableIRQ(OTG_FS_IRQn);
}
