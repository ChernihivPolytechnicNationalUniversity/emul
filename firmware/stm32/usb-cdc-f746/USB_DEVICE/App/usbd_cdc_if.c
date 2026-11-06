#include "usbd_cdc_if.h"

uint8_t UserRxBufferFS[APP_RX_DATA_SIZE];
uint8_t UserTxBufferFS[APP_TX_DATA_SIZE];
extern USBD_HandleTypeDef hUsbDeviceFS;

volatile uint32_t cdc_baud = 115200;
volatile uint8_t cdc_dtr, cdc_rts;
static uint8_t line_coding[7] = { 0x00, 0xC2, 0x01, 0x00, 0x00, 0x00, 0x08 };

static uint8_t ring[1024];
static volatile uint32_t ring_head, ring_tail;

static int8_t CDC_Init_FS(void);
static int8_t CDC_DeInit_FS(void);
static int8_t CDC_Control_FS(uint8_t cmd, uint8_t *pbuf, uint16_t length);
static int8_t CDC_Receive_FS(uint8_t *pbuf, uint32_t *Len);
static int8_t CDC_TransmitCplt_FS(uint8_t *pbuf, uint32_t *Len, uint8_t epnum);

USBD_CDC_ItfTypeDef USBD_Interface_fops_FS = { CDC_Init_FS, CDC_DeInit_FS, CDC_Control_FS, CDC_Receive_FS, CDC_TransmitCplt_FS };

static int8_t CDC_Init_FS(void)
{
  USBD_CDC_SetTxBuffer(&hUsbDeviceFS, UserTxBufferFS, 0);
  USBD_CDC_SetRxBuffer(&hUsbDeviceFS, UserRxBufferFS);
  return USBD_OK;
}

static int8_t CDC_DeInit_FS(void)
{
  cdc_dtr = cdc_rts = 0;
  return USBD_OK;
}

static int8_t CDC_Control_FS(uint8_t cmd, uint8_t *pbuf, uint16_t length)
{
  switch (cmd) {
  case CDC_SET_LINE_CODING:
    for (int i = 0; i < 7; i++) line_coding[i] = pbuf[i];
    cdc_baud = (uint32_t)pbuf[0] | ((uint32_t)pbuf[1] << 8) | ((uint32_t)pbuf[2] << 16) | ((uint32_t)pbuf[3] << 24);
    break;
  case CDC_GET_LINE_CODING:
    for (int i = 0; i < 7; i++) pbuf[i] = line_coding[i];
    break;
  case CDC_SET_CONTROL_LINE_STATE: {
    USBD_SetupReqTypedef *req = (USBD_SetupReqTypedef *)pbuf;
    cdc_dtr = (req->wValue & 1) != 0;
    cdc_rts = (req->wValue & 2) != 0;
    break;
  }
  default:
    break;
  }
  (void)length;
  return USBD_OK;
}

static int8_t CDC_Receive_FS(uint8_t *Buf, uint32_t *Len)
{
  for (uint32_t i = 0; i < *Len; i++) {
    uint32_t next = (ring_head + 1) % sizeof ring;
    if (next == ring_tail) break;
    ring[ring_head] = Buf[i];
    ring_head = next;
  }
  USBD_CDC_SetRxBuffer(&hUsbDeviceFS, &Buf[0]);
  USBD_CDC_ReceivePacket(&hUsbDeviceFS);
  return USBD_OK;
}

uint32_t CDC_Read(uint8_t *out, uint32_t max)
{
  uint32_t n = 0;
  while (n < max && ring_tail != ring_head) {
    out[n++] = ring[ring_tail];
    ring_tail = (ring_tail + 1) % sizeof ring;
  }
  return n;
}

uint8_t CDC_Transmit_FS(uint8_t *Buf, uint16_t Len)
{
  USBD_CDC_HandleTypeDef *hcdc = (USBD_CDC_HandleTypeDef *)hUsbDeviceFS.pClassData;
  if (hcdc == NULL) return USBD_FAIL;
  if (hcdc->TxState != 0) return USBD_BUSY;
  for (uint16_t i = 0; i < Len && i < APP_TX_DATA_SIZE; i++) UserTxBufferFS[i] = Buf[i];
  USBD_CDC_SetTxBuffer(&hUsbDeviceFS, UserTxBufferFS, Len);
  return USBD_CDC_TransmitPacket(&hUsbDeviceFS);
}

static int8_t CDC_TransmitCplt_FS(uint8_t *Buf, uint32_t *Len, uint8_t epnum)
{
  (void)Buf;
  (void)Len;
  (void)epnum;
  return USBD_OK;
}
