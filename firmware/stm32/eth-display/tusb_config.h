/* TinyUSB for one serial port on the OTG FS core, without an RTOS. The build gives CFG_TUSB_MCU. */
#pragma once

#define CFG_TUSB_OS               OPT_OS_NONE
#define CFG_TUD_ENABLED           1
#define CFG_TUD_MAX_SPEED         OPT_MODE_FULL_SPEED
#define CFG_TUD_ENDPOINT0_SIZE    64

#define CFG_TUD_CDC               1
#define CFG_TUD_CDC_RX_BUFSIZE    64
#define CFG_TUD_CDC_TX_BUFSIZE    1024 /* the lines from before the PC opens the port wait here */
#define CFG_TUD_CDC_EP_BUFSIZE    64
