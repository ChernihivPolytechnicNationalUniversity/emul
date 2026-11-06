/*
 * USB CDC ACM on a WeAct Black Pill F411 with libopencm3's own USB stack (lib/usb/usb_f107.c,
 * the DWC2 "otgfs" driver), polled from the main loop as libopencm3's examples do — no interrupt.
 *
 * libopencm3's usbd_init switches VBUS sensing on (GCCFG.VBUSBSEN) and never NOVBUSSENS. On a
 * Black Pill PA9 is not wired to VBUS, so the core sees no B session and never pulls D+ up: the PC
 * sees nothing. The well-known fix is one line after usbd_init; FIX_VBUS=1 builds with it.
 *
 * The program: bytes from the PC come back upper-cased; "?" answers with the line coding and the
 * DTR/RTS the PC set (SET_LINE_CODING / SET_CONTROL_LINE_STATE, kept by the control callback).
 */
#include <stdio.h>
#include <string.h>
#include <libopencm3/stm32/rcc.h>
#include <libopencm3/stm32/gpio.h>
#include <libopencm3/stm32/flash.h>
#include <libopencm3/stm32/pwr.h>
#include <libopencm3/usb/dwc/otg_fs.h>
#include <libopencm3/usb/usbd.h>
#include <libopencm3/usb/cdc.h>

#ifndef FIX_VBUS
#define FIX_VBUS 0
#endif

/* HSE 25 MHz → PLL: /25 ×192 /2 = 96 MHz SYSCLK, /4 = 48 MHz for the OTG PHY. */
static const struct rcc_clock_scale clock_96mhz = {
	.pllm = 25, .plln = 192, .pllp = 2, .pllq = 4, .pllr = 0,
	.pll_source = RCC_CFGR_PLLSRC_HSE_CLK,
	.flash_config = FLASH_ACR_DCEN | FLASH_ACR_ICEN | FLASH_ACR_LATENCY_3WS,
	.hpre = RCC_CFGR_HPRE_NODIV, .ppre1 = RCC_CFGR_PPRE_DIV2, .ppre2 = RCC_CFGR_PPRE_NODIV,
	.voltage_scale = PWR_SCALE1,
	.ahb_frequency = 96000000, .apb1_frequency = 48000000, .apb2_frequency = 96000000,
};

static const struct usb_device_descriptor dev = {
	.bLength = USB_DT_DEVICE_SIZE,
	.bDescriptorType = USB_DT_DEVICE,
	.bcdUSB = 0x0200,
	.bDeviceClass = USB_CLASS_CDC,
	.bMaxPacketSize0 = 64,
	.idVendor = 0x1209,   /* pid.codes */
	.idProduct = 0x0001,  /* pid.codes test PID */
	.bcdDevice = 0x0100,
	.iManufacturer = 1,
	.iProduct = 2,
	.iSerialNumber = 3,
	.bNumConfigurations = 1,
};

static const struct usb_endpoint_descriptor comm_endp[] = {{
	.bLength = USB_DT_ENDPOINT_SIZE, .bDescriptorType = USB_DT_ENDPOINT,
	.bEndpointAddress = 0x83, .bmAttributes = USB_ENDPOINT_ATTR_INTERRUPT, .wMaxPacketSize = 16, .bInterval = 255,
}};

static const struct usb_endpoint_descriptor data_endp[] = {{
	.bLength = USB_DT_ENDPOINT_SIZE, .bDescriptorType = USB_DT_ENDPOINT,
	.bEndpointAddress = 0x01, .bmAttributes = USB_ENDPOINT_ATTR_BULK, .wMaxPacketSize = 64, .bInterval = 1,
}, {
	.bLength = USB_DT_ENDPOINT_SIZE, .bDescriptorType = USB_DT_ENDPOINT,
	.bEndpointAddress = 0x82, .bmAttributes = USB_ENDPOINT_ATTR_BULK, .wMaxPacketSize = 64, .bInterval = 1,
}};

static const struct {
	struct usb_cdc_header_descriptor header;
	struct usb_cdc_call_management_descriptor call_mgmt;
	struct usb_cdc_acm_descriptor acm;
	struct usb_cdc_union_descriptor cdc_union;
} __attribute__((packed)) cdcacm_functional = {
	.header = { .bFunctionLength = sizeof(struct usb_cdc_header_descriptor), .bDescriptorType = CS_INTERFACE, .bDescriptorSubtype = USB_CDC_TYPE_HEADER, .bcdCDC = 0x0110 },
	.call_mgmt = { .bFunctionLength = sizeof(struct usb_cdc_call_management_descriptor), .bDescriptorType = CS_INTERFACE, .bDescriptorSubtype = USB_CDC_TYPE_CALL_MANAGEMENT, .bmCapabilities = 0, .bDataInterface = 1 },
	.acm = { .bFunctionLength = sizeof(struct usb_cdc_acm_descriptor), .bDescriptorType = CS_INTERFACE, .bDescriptorSubtype = USB_CDC_TYPE_ACM, .bmCapabilities = 2 },
	.cdc_union = { .bFunctionLength = sizeof(struct usb_cdc_union_descriptor), .bDescriptorType = CS_INTERFACE, .bDescriptorSubtype = USB_CDC_TYPE_UNION, .bControlInterface = 0, .bSubordinateInterface0 = 1 },
};

static const struct usb_interface_descriptor comm_iface[] = {{
	.bLength = USB_DT_INTERFACE_SIZE, .bDescriptorType = USB_DT_INTERFACE,
	.bInterfaceNumber = 0, .bNumEndpoints = 1,
	.bInterfaceClass = USB_CLASS_CDC, .bInterfaceSubClass = USB_CDC_SUBCLASS_ACM, .bInterfaceProtocol = USB_CDC_PROTOCOL_AT,
	.endpoint = comm_endp, .extra = &cdcacm_functional, .extralen = sizeof(cdcacm_functional),
}};

static const struct usb_interface_descriptor data_iface[] = {{
	.bLength = USB_DT_INTERFACE_SIZE, .bDescriptorType = USB_DT_INTERFACE,
	.bInterfaceNumber = 1, .bNumEndpoints = 2, .bInterfaceClass = USB_CLASS_DATA,
	.endpoint = data_endp,
}};

static const struct usb_interface ifaces[] = {
	{ .num_altsetting = 1, .altsetting = comm_iface },
	{ .num_altsetting = 1, .altsetting = data_iface },
};

static const struct usb_config_descriptor config = {
	.bLength = USB_DT_CONFIGURATION_SIZE, .bDescriptorType = USB_DT_CONFIGURATION,
	.bNumInterfaces = 2, .bConfigurationValue = 1, .bmAttributes = 0x80, .bMaxPower = 50,
	.interface = ifaces,
};

static const char *usb_strings[] = { "libopencm3", "Black Pill CDC-ACM", "0001" };

static uint8_t usbd_control_buffer[128];
static struct usb_cdc_line_coding coding = { .dwDTERate = 9600, .bCharFormat = 0, .bParityType = 0, .bDataBits = 8 };
static uint16_t lines;

static enum usbd_request_return_codes control_request(usbd_device *usbd_dev, struct usb_setup_data *req, uint8_t **buf, uint16_t *len,
	void (**complete)(usbd_device *usbd_dev, struct usb_setup_data *req))
{
	(void)usbd_dev;
	(void)complete;
	switch (req->bRequest) {
	case USB_CDC_REQ_SET_CONTROL_LINE_STATE:
		lines = req->wValue;
		return USBD_REQ_HANDLED;
	case USB_CDC_REQ_SET_LINE_CODING:
		if (*len < sizeof(struct usb_cdc_line_coding))
			return USBD_REQ_NOTSUPP;
		memcpy(&coding, *buf, sizeof coding);
		return USBD_REQ_HANDLED;
	case USB_CDC_REQ_GET_LINE_CODING:
		*buf = (uint8_t *)&coding;
		*len = sizeof coding;
		return USBD_REQ_HANDLED;
	}
	return USBD_REQ_NOTSUPP;
}

static void data_rx(usbd_device *usbd_dev, uint8_t ep)
{
	(void)ep;
	char buf[64];
	int len = usbd_ep_read_packet(usbd_dev, 0x01, buf, sizeof buf);
	/*
	 * Answered from the callback, as libopencm3's examples do: dwc_poll sets SNAK on an IN endpoint
	 * when it handles its XFRC, so a packet armed from the main loop between the transfer
	 * completing and the poll seeing it would be NAKed for good.
	 */
	char out[64 + 32];
	int n = 0;
	for (int i = 0; i < len; i++) {
		if (buf[i] == '?')
			n += snprintf(out + n, sizeof out - n, "baud %lu dtr %u rts %u\r\n", (unsigned long)coding.dwDTERate, lines & 1, (lines >> 1) & 1);
		else
			out[n++] = (buf[i] >= 'a' && buf[i] <= 'z') ? buf[i] - 32 : buf[i];
	}
	for (int at = 0; at < n; at += 64) {
		int chunk = n - at < 64 ? n - at : 64;
		while (usbd_ep_write_packet(usbd_dev, 0x82, out + at, chunk) == 0) {}
	}
}

static void set_config(usbd_device *usbd_dev, uint16_t wValue)
{
	(void)wValue;
	usbd_ep_setup(usbd_dev, 0x01, USB_ENDPOINT_ATTR_BULK, 64, data_rx);
	usbd_ep_setup(usbd_dev, 0x82, USB_ENDPOINT_ATTR_BULK, 64, NULL);
	usbd_ep_setup(usbd_dev, 0x83, USB_ENDPOINT_ATTR_INTERRUPT, 16, NULL);
	usbd_register_control_callback(usbd_dev, USB_REQ_TYPE_CLASS | USB_REQ_TYPE_INTERFACE, USB_REQ_TYPE_TYPE | USB_REQ_TYPE_RECIPIENT, control_request);
}

int main(void)
{
	rcc_clock_setup_pll(&clock_96mhz);
	rcc_periph_clock_enable(RCC_GPIOA);
	rcc_periph_clock_enable(RCC_OTGFS);
	gpio_mode_setup(GPIOA, GPIO_MODE_AF, GPIO_PUPD_NONE, GPIO11 | GPIO12);
	gpio_set_af(GPIOA, GPIO_AF10, GPIO11 | GPIO12);

	usbd_device *usbd_dev = usbd_init(&otgfs_usb_driver, &dev, &config, usb_strings, 3, usbd_control_buffer, sizeof usbd_control_buffer);
#if FIX_VBUS
	/* PA9 is free on a Black Pill: no VBUS sensing, the core assumes a session. */
	OTG_FS_GCCFG |= OTG_GCCFG_NOVBUSSENS;
	OTG_FS_GCCFG &= ~OTG_GCCFG_VBUSBSEN;
#endif
	usbd_register_set_config_callback(usbd_dev, set_config);

	for (;;)
		usbd_poll(usbd_dev);
}
