/*
 * Descriptors of a composite device: a CDC ACM port (interfaces 0–1, IAD) and a boot-style HID
 * keyboard (interface 2). Endpoints fit the F4's four: EP1 IN the CDC notification, EP2 the
 * CDC data pair, EP3 IN the keyboard's reports.
 */
#include "tusb.h"
#include "usb_descriptors.h"
#include "stm32f4xx.h"
#include <string.h>

static tusb_desc_device_t const desc_device = {
  .bLength = sizeof(tusb_desc_device_t),
  .bDescriptorType = TUSB_DESC_DEVICE,
  .bcdUSB = 0x0200,
  // IAD: Miscellaneous / Common / Interface Association.
  .bDeviceClass = TUSB_CLASS_MISC,
  .bDeviceSubClass = MISC_SUBCLASS_COMMON,
  .bDeviceProtocol = MISC_PROTOCOL_IAD,
  .bMaxPacketSize0 = CFG_TUD_ENDPOINT0_SIZE,
  .idVendor = 0xCAFE,
  .idProduct = 0x4005,
  .bcdDevice = 0x0100,
  .iManufacturer = 1,
  .iProduct = 2,
  .iSerialNumber = 3,
  .bNumConfigurations = 1,
};

uint8_t const *tud_descriptor_device_cb(void) {
  return (uint8_t const *)&desc_device;
}

uint8_t const desc_hid_report[] = {
  TUD_HID_REPORT_DESC_KEYBOARD(HID_REPORT_ID(REPORT_ID_KEYBOARD)),
};

uint8_t const *tud_hid_descriptor_report_cb(uint8_t instance) {
  (void)instance;
  return desc_hid_report;
}

enum { ITF_NUM_CDC = 0, ITF_NUM_CDC_DATA, ITF_NUM_HID, ITF_NUM_TOTAL };

#define EPNUM_CDC_NOTIF 0x81
#define EPNUM_CDC_OUT   0x02
#define EPNUM_CDC_IN    0x82
#define EPNUM_HID       0x83
#define CONFIG_TOTAL_LEN (TUD_CONFIG_DESC_LEN + TUD_CDC_DESC_LEN + TUD_HID_DESC_LEN)

static uint8_t const desc_configuration[] = {
  TUD_CONFIG_DESCRIPTOR(1, ITF_NUM_TOTAL, 0, CONFIG_TOTAL_LEN, 0x00, 100),
  TUD_CDC_DESCRIPTOR(ITF_NUM_CDC, 4, EPNUM_CDC_NOTIF, 8, EPNUM_CDC_OUT, EPNUM_CDC_IN, 64),
  TUD_HID_DESCRIPTOR(ITF_NUM_HID, 5, HID_ITF_PROTOCOL_KEYBOARD, sizeof(desc_hid_report), EPNUM_HID, CFG_TUD_HID_EP_BUFSIZE, 10),
};

uint8_t const *tud_descriptor_configuration_cb(uint8_t index) {
  (void)index;
  return desc_configuration;
}

static char const *const strings[] = {
  NULL,  // 0: language, sent as is below
  "TinyUSB",
  "Black Pill CDC + keyboard",
  NULL,  // 3: serial number, from the chip's UID
  "TinyUSB CDC",
  "TinyUSB keyboard",
};

static uint16_t desc_str[32 + 1];

/** The UID's 96 bits as 24 hex digits, as ST's own serial strings are made. */
static size_t serial_from_uid(uint16_t *out) {
  uint32_t const *uid = (uint32_t const *)UID_BASE;
  size_t n = 0;
  for (int w = 0; w < 3; w++)
    for (int d = 7; d >= 0; d--) out[n++] = "0123456789ABCDEF"[(uid[w] >> (4 * d)) & 0xf];
  return n;
}

uint16_t const *tud_descriptor_string_cb(uint8_t index, uint16_t langid) {
  (void)langid;
  size_t chars;
  if (index == 0) {
    desc_str[1] = 0x0409;
    chars = 1;
  } else if (index == 3) {
    chars = serial_from_uid(desc_str + 1);
  } else {
    if (index >= sizeof strings / sizeof strings[0]) return NULL;
    char const *s = strings[index];
    chars = strlen(s);
    if (chars > 32) chars = 32;
    for (size_t i = 0; i < chars; i++) desc_str[1 + i] = (uint8_t)s[i];
  }
  desc_str[0] = (uint16_t)((TUSB_DESC_STRING << 8) | (2 * chars + 2));
  return desc_str;
}
