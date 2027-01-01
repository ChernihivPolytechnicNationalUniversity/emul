#include <ctype.h>
#include "FreeRTOS.h"
#include "board.h"
#include "task.h"
#include "usbd_cdc_acm.h"
#include "usbd_core.h"

#define IN_EP 0x81
#define OUT_EP 0x02
#define NOTIFY_EP 0x83
#ifdef CONFIG_USB_HS
#define PACKET 512
#else
#define PACKET 64
#endif

static const uint8_t device[] = { USB_DEVICE_DESCRIPTOR_INIT(USB_2_0, 0xEF, 0x02, 0x01, 0xFFFF, 0xFFFF, 0x0100, 0x01) };
static const uint8_t config[] = {
    USB_CONFIG_DESCRIPTOR_INIT(9 + CDC_ACM_DESCRIPTOR_LEN, 0x02, 0x01, USB_CONFIG_BUS_POWERED, 100),
    CDC_ACM_DESCRIPTOR_INIT(0x00, NOTIFY_EP, OUT_EP, IN_EP, PACKET, 0x02),
};
static const uint8_t qualifier[] = { 0x0A, USB_DESCRIPTOR_TYPE_DEVICE_QUALIFIER, 0x00, 0x02, 0x00, 0x00, 0x00, 0x40, 0x00, 0x00 };
static const char *const strings[] = { (const char[]){ 0x09, 0x04 }, "emul", "M0S Dock echo", "1" };

static const uint8_t *device_of(uint8_t speed) { return device; }
static const uint8_t *config_of(uint8_t speed) { return config; }
static const uint8_t *qualifier_of(uint8_t speed) { return qualifier; }
static const char *string_of(uint8_t speed, uint8_t index) { return index < 4 ? strings[index] : NULL; }
static const struct usb_descriptor descriptor = {
    .device_descriptor_callback = device_of,
    .config_descriptor_callback = config_of,
    .device_quality_descriptor_callback = qualifier_of,
    .string_descriptor_callback = string_of,
};

static USB_NOCACHE_RAM_SECTION USB_MEM_ALIGNX uint8_t heard[PACKET];
static USB_NOCACHE_RAM_SECTION USB_MEM_ALIGNX uint8_t said[PACKET];
static volatile bool ready;
static volatile bool open;
static volatile bool sending;
static volatile uint32_t waiting;

static void on_event(uint8_t bus, uint8_t event) {
    if (event == USBD_EVENT_CONFIGURED) {
        sending = false;
        waiting = 0;
        ready = true;
        usbd_ep_start_read(bus, OUT_EP, heard, PACKET);
    } else if (event == USBD_EVENT_RESET || event == USBD_EVENT_DISCONNECTED) {
        ready = false;
        open = false;
    }
}
static void on_heard(uint8_t bus, uint8_t endpoint, uint32_t bytes) { waiting = bytes; }
static void on_sent(uint8_t bus, uint8_t endpoint, uint32_t bytes) { sending = false; }
void usbd_cdc_acm_set_dtr(uint8_t bus, uint8_t interface, bool dtr) { open = dtr; }

static struct usbd_endpoint out = { .ep_addr = OUT_EP, .ep_cb = on_heard };
static struct usbd_endpoint in = { .ep_addr = IN_EP, .ep_cb = on_sent };
static struct usbd_interface control;
static struct usbd_interface data;

static void send(uint32_t bytes) {
    sending = true;
    usbd_ep_start_write(0, IN_EP, said, bytes);
}

static void echo(void *unused) {
    usbd_desc_register(0, &descriptor);
    usbd_add_interface(0, usbd_cdc_acm_init_intf(0, &control));
    usbd_add_interface(0, usbd_cdc_acm_init_intf(0, &data));
    usbd_add_endpoint(0, &out);
    usbd_add_endpoint(0, &in);
    usbd_initialize(0, 0, on_event);

    TickType_t last = 0;
    while (1) {
        vTaskDelay(1);
        if (!ready || !open || sending) continue;
        if (waiting) {
            uint32_t bytes = waiting;
            for (uint32_t i = 0; i < bytes; i++) said[i] = toupper(heard[i]);
            waiting = 0;
            usbd_ep_start_read(0, OUT_EP, heard, PACKET);
            send(bytes);
        } else if (xTaskGetTickCount() - last >= pdMS_TO_TICKS(200)) {
            last = xTaskGetTickCount();
            memcpy(said, "tick\r\n", 6);
            send(6);
        }
    }
}

int main(void) {
    xTaskCreate(echo, "echo", 1024, NULL, configMAX_PRIORITIES - 2, NULL);
}
