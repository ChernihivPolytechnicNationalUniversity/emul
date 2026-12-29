#include "log.h"
#include "stm32f4xx_hal.h"
#include "tusb.h"
#include <stdarg.h>
#include <stdio.h>
#include <string.h>

/* What was said before the PC knew the board: a USB reset empties TinyUSB's own buffer. */
static char early[512];

void say(const char *format, ...) {
  char line[96];
  uint32_t ms = HAL_GetTick();
  int n = sprintf(line, "[%3lu.%03lu] ", (unsigned long)(ms / 1000), (unsigned long)(ms % 1000));
  va_list values;
  va_start(values, format);
  vsnprintf(line + n, sizeof line - n - 2, format, values);
  va_end(values);
  strcat(line, "\r\n");
  if (!tud_mounted()) { strncat(early, line, sizeof early - strlen(early) - 1); return; }
  tud_cdc_write_str(line);
  tud_cdc_write_flush();
}

/* PA11 is D-, PA12 is D+; the 48 MHz come from the PLL's Q output. */
void log_start(void) {
  GPIO_InitTypeDef pins = {.Pin = GPIO_PIN_11 | GPIO_PIN_12, .Mode = GPIO_MODE_AF_PP, .Speed = GPIO_SPEED_FREQ_VERY_HIGH, .Alternate = GPIO_AF10_OTG_FS};
  tusb_rhport_init_t device = {.role = TUSB_ROLE_DEVICE, .speed = TUSB_SPEED_AUTO};
  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_USB_OTG_FS_CLK_ENABLE();
  HAL_GPIO_Init(GPIOA, &pins);
  HAL_NVIC_SetPriority(OTG_FS_IRQn, 6, 0);
  tusb_init(0, &device);
}
void log_poll(void) {
  tud_task();
  if (!early[0] || !tud_mounted()) return;
  tud_cdc_write_str(early);
  tud_cdc_write_flush();
  early[0] = 0;
}

void OTG_FS_IRQHandler(void) { tud_int_handler(0); }
uint32_t tusb_time_millis_api(void) { return HAL_GetTick(); }

/* ---- What the board tells the PC about itself ---- */
uint8_t const *tud_descriptor_device_cb(void) {
  static tusb_desc_device_t const device = {
    .bLength = sizeof device, .bDescriptorType = TUSB_DESC_DEVICE, .bcdUSB = 0x0200,
    .bDeviceClass = TUSB_CLASS_MISC, .bDeviceSubClass = MISC_SUBCLASS_COMMON, .bDeviceProtocol = MISC_PROTOCOL_IAD,
    .bMaxPacketSize0 = CFG_TUD_ENDPOINT0_SIZE, .idVendor = 0xCAFE, .idProduct = 0x4001, .bcdDevice = 0x0100,
    .iManufacturer = 1, .iProduct = 2, .bNumConfigurations = 1,
  };
  return (uint8_t const *)&device;
}
uint8_t const *tud_descriptor_configuration_cb(uint8_t index) {
  static uint8_t const configuration[] = {
    TUD_CONFIG_DESCRIPTOR(1, 2, 0, TUD_CONFIG_DESC_LEN + TUD_CDC_DESC_LEN, 0, 100),
    TUD_CDC_DESCRIPTOR(0, 2, 0x81, 8, 0x02, 0x82, 64),
  };
  (void)index;
  return configuration;
}
uint16_t const *tud_descriptor_string_cb(uint8_t index, uint16_t language) {
  static const char *const strings[] = {NULL, "Olimex", "STM32-E407 log"};
  static uint16_t answer[1 + 16];
  int n = 1;
  (void)language;
  if (index > 2) return NULL;
  if (index) for (const char *c = strings[index]; *c && n <= 16; c++) answer[n++] = *c;
  else answer[n++] = 0x0409;
  answer[0] = TUSB_DESC_STRING << 8 | 2 * n;
  return answer;
}
