#ifndef __USBD_CDC_IF_H__
#define __USBD_CDC_IF_H__
#include "usbd_cdc.h"
#define APP_RX_DATA_SIZE 512
#define APP_TX_DATA_SIZE 512
extern USBD_CDC_ItfTypeDef USBD_Interface_fops_FS;
extern volatile uint32_t cdc_baud;
extern volatile uint8_t cdc_dtr, cdc_rts;
uint8_t CDC_Transmit_FS(uint8_t *Buf, uint16_t Len);
/* Bytes the PC sent, taken out of the receive ring. */
uint32_t CDC_Read(uint8_t *out, uint32_t max);
#endif
