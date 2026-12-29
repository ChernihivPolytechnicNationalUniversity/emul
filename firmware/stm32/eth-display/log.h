/* The log on a serial port of the board's own: USB_OTG1 as a CDC device, by TinyUSB. */
#pragma once

void log_start(void);
/* As often as the loop comes round: USB has no other thread. */
void log_poll(void);
/* A line with the seconds since the start before it. */
void say(const char *format, ...);
