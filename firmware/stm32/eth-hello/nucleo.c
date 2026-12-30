/*
 * Nucleo-F429ZI: the STM32's own MAC on ST's HAL, LAN8742A over RMII (UM1974 Table 11). With OLIMEX_E407 the same on the
 * Olimex STM32-E407: LAN8710A, TXD1 on PG14, 12 MHz crystal, USART3 on PB10/PB11 (schematic Rev. F).
 *
 *   LD1 (green)  blinks until the board has an address, then stays lit
 *   LD2 (blue)   turns over with every ping the neighbour answered
 *   VCP          115200 8N1: the address, the link and the neighbour in words
 */
#if defined STM32F429xx || defined NUCLEO_F767ZI || defined OLIMEX_E407
#ifdef NUCLEO_F767ZI
#include "stm32f7xx_hal.h"
#else
#include "stm32f4xx_hal.h"
#endif
#include "net.h"
#include <stdio.h>
#include <string.h>

#ifdef OLIMEX_E407
const char *const port_board = "Olimex STM32-E407", *const port_controller = "LAN8710A";
#define TXD1_PORT GPIOG
#define TXD1_PIN GPIO_PIN_14
#define UART_PORT GPIOB
#define UART_PINS (GPIO_PIN_10 | GPIO_PIN_11)
#define HSE_SOURCE RCC_HSE_ON
#define HSE_DIVIDER 6
#else
#ifdef NUCLEO_F767ZI
const char *const port_board = "Nucleo-F767ZI";
#else
const char *const port_board = "Nucleo-F429ZI";
#endif
const char *const port_controller = "LAN8742A";
#define TXD1_PORT GPIOB
#define TXD1_PIN GPIO_PIN_13
#define UART_PORT GPIOD
#define UART_PINS (GPIO_PIN_8 | GPIO_PIN_9)
#define HSE_SOURCE RCC_HSE_BYPASS
#define HSE_DIVIDER 4
#endif

#define PHY 0
#define PHY_SPECIAL 31 /* PHYSCSR: what the two ends agreed on */

static ETH_HandleTypeDef heth;
static UART_HandleTypeDef huart3;
static ETH_DMADescTypeDef rx_ring[ETH_RX_DESC_CNT], tx_ring[ETH_TX_DESC_CNT];

/* One buffer more than the ring holds: the one being read. */
#define BUFFERS (ETH_RX_DESC_CNT + 1)
static uint8_t buffers[BUFFERS][1536] __attribute__((aligned(4)));
static uint8_t taken[BUFFERS];
static uint16_t rx_size;

static void fail(void) { for (;;) {} }

void HAL_ETH_RxAllocateCallback(uint8_t **buff) {
  *buff = NULL;
  for (int i = 0; i < BUFFERS && !*buff; i++) if (!taken[i]) { taken[i] = 1; *buff = buffers[i]; }
}
void HAL_ETH_RxLinkCallback(void **start, void **end, uint8_t *buff, uint16_t length) {
  *start = *end = buff;
  rx_size = length;
}
void HAL_ETH_MspInit(ETH_HandleTypeDef *h) {
  GPIO_InitTypeDef pin = {.Mode = GPIO_MODE_AF_PP, .Speed = GPIO_SPEED_FREQ_VERY_HIGH, .Alternate = GPIO_AF11_ETH};
  (void)h;
  __HAL_RCC_ETH_CLK_ENABLE();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_GPIOC_CLK_ENABLE();
  __HAL_RCC_GPIOG_CLK_ENABLE();
  pin.Pin = GPIO_PIN_1 | GPIO_PIN_2 | GPIO_PIN_7; HAL_GPIO_Init(GPIOA, &pin); /* REF_CLK, MDIO, CRS_DV */
  pin.Pin = TXD1_PIN; HAL_GPIO_Init(TXD1_PORT, &pin);
  pin.Pin = GPIO_PIN_1 | GPIO_PIN_4 | GPIO_PIN_5; HAL_GPIO_Init(GPIOC, &pin); /* MDC, RXD0, RXD1 */
  pin.Pin = GPIO_PIN_11 | GPIO_PIN_13; HAL_GPIO_Init(GPIOG, &pin);             /* TX_EN, TXD0 */
  HAL_NVIC_SetPriority(ETH_IRQn, 5, 0);
  HAL_NVIC_EnableIRQ(ETH_IRQn);
}
void ETH_IRQHandler(void) { HAL_ETH_IRQHandler(&heth); }
void HAL_UART_MspInit(UART_HandleTypeDef *h) {
  GPIO_InitTypeDef pin = {.Pin = UART_PINS, .Mode = GPIO_MODE_AF_PP, .Speed = GPIO_SPEED_FREQ_HIGH, .Alternate = GPIO_AF7_USART3};
  (void)h;
  __HAL_RCC_USART3_CLK_ENABLE();
  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_GPIOD_CLK_ENABLE();
  HAL_GPIO_Init(UART_PORT, &pin);
}

/* HSE in bypass, the ST-LINK's 8 MHz: 168 MHz. */
static void clocks(void) {
  RCC_OscInitTypeDef osc = {.OscillatorType = RCC_OSCILLATORTYPE_HSE, .HSEState = HSE_SOURCE,
    .PLL = {.PLLState = RCC_PLL_ON, .PLLSource = RCC_PLLSOURCE_HSE, .PLLM = HSE_DIVIDER, .PLLN = 168, .PLLP = RCC_PLLP_DIV2, .PLLQ = 7}};
  RCC_ClkInitTypeDef clk = {.ClockType = RCC_CLOCKTYPE_HCLK | RCC_CLOCKTYPE_SYSCLK | RCC_CLOCKTYPE_PCLK1 | RCC_CLOCKTYPE_PCLK2,
    .SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK, .AHBCLKDivider = RCC_SYSCLK_DIV1, .APB1CLKDivider = RCC_HCLK_DIV4, .APB2CLKDivider = RCC_HCLK_DIV2};
  __HAL_RCC_PWR_CLK_ENABLE();
  __HAL_PWR_VOLTAGESCALING_CONFIG(PWR_REGULATOR_VOLTAGE_SCALE1);
  if (HAL_RCC_OscConfig(&osc) != HAL_OK || HAL_RCC_ClockConfig(&clk, FLASH_LATENCY_5) != HAL_OK) fail();
}

static void print(const char *line) { HAL_UART_Transmit(&huart3, (const uint8_t *)line, strlen(line), 100); }

void port_send(uint16_t n) {
  ETH_BufferTypeDef buffer = {.buffer = net_out, .len = n};
  ETH_TxPacketConfigTypeDef packet = {.Attributes = ETH_TX_PACKETS_FEATURES_CSUM | ETH_TX_PACKETS_FEATURES_CRCPAD, .Length = n, .TxBuffer = &buffer,
    .ChecksumCtrl = ETH_CHECKSUM_IPHDR_PAYLOAD_INSERT_PHDR_CALC, .CRCPadCtrl = ETH_CRC_PAD_INSERT, .pData = net_out};
  if (heth.gState != HAL_ETH_STATE_STARTED) return;
  HAL_ETH_Transmit(&heth, &packet, 20);
  HAL_ETH_ReleaseTxPacket(&heth);
}

/* The link as ST's LAN8742 driver reads it: BSR twice, for its status holds a loss until read. */
static uint32_t phy_link(void) {
  uint32_t bsr = 0, mode = 0;
  HAL_ETH_ReadPHYRegister(&heth, PHY, PHY_BSR, &bsr);
  HAL_ETH_ReadPHYRegister(&heth, PHY, PHY_BSR, &bsr);
  if (!(bsr & PHY_LINKED_STATUS)) return 0;
  HAL_ETH_ReadPHYRegister(&heth, PHY, PHY_SPECIAL, &mode);
  return mode & 0x1000 ? mode & 0x1C : 0;
}
static void link_changed(uint32_t mode) {
  char line[48];
  if (!mode) { HAL_ETH_Stop_IT(&heth); return print("link down\r\n"); }
  ETH_MACConfigTypeDef mac;
  HAL_ETH_GetMACConfig(&heth, &mac);
  mac.Speed = mode & 8 ? ETH_SPEED_100M : ETH_SPEED_10M;
  mac.DuplexMode = mode & 16 ? ETH_FULLDUPLEX_MODE : ETH_HALFDUPLEX_MODE;
  HAL_ETH_SetMACConfig(&heth, &mac);
  HAL_ETH_Start_IT(&heth);
  snprintf(line, sizeof line, "link up, %s Mbit/s %s duplex\r\n", mode & 8 ? "100" : "10", mode & 16 ? "full" : "half");
  print(line);
}

int main(void) {
  HAL_Init();
  clocks();
  huart3.Instance = USART3;
  huart3.Init = (UART_InitTypeDef){.BaudRate = 115200, .WordLength = UART_WORDLENGTH_8B, .StopBits = UART_STOPBITS_1, .Parity = UART_PARITY_NONE, .Mode = UART_MODE_TX_RX};
  if (HAL_UART_Init(&huart3) != HAL_OK) fail();
  __HAL_RCC_GPIOB_CLK_ENABLE();
  GPIO_InitTypeDef led = {.Pin = GPIO_PIN_0 | GPIO_PIN_7, .Mode = GPIO_MODE_OUTPUT_PP};
  HAL_GPIO_Init(GPIOB, &led);

  uint32_t id = HAL_GetUIDw0() * 31 + HAL_GetUIDw1() * 17 + HAL_GetUIDw2();
  id ^= id >> 16;
  static uint8_t mac[6] = {0x02, 0x4E, 0x55};
  mac[3] = id >> 16; mac[4] = id >> 8; mac[5] = id;
  heth.Instance = ETH;
  heth.Init = (ETH_InitTypeDef){.MACAddr = mac, .MediaInterface = HAL_ETH_RMII_MODE, .TxDesc = tx_ring, .RxDesc = rx_ring, .RxBuffLen = 1536};
  if (HAL_ETH_Init(&heth) != HAL_OK) { print("no answer from the PHY\r\n"); fail(); }
  net_init(mac);

  char line[96];
  uint32_t mode = 0, checked = 0, replies = 0;
  int state = NET_NONE;
  for (;;) {
    uint32_t ms = HAL_GetTick();
    void *frame;
    while (HAL_ETH_ReadData(&heth, &frame) == HAL_OK) {
      net_take(frame, rx_size, ms);
      taken[((uint8_t *)frame - buffers[0]) / sizeof buffers[0]] = 0;
    }
    if (ms - checked >= 250) {
      uint32_t now = phy_link();
      checked = ms;
      if (now != mode) link_changed(mode = now);
    }
    net_poll(ms, mode != 0);
    if (net.state != state) {
      state = net.state;
      if (state) {
        snprintf(line, sizeof line, "address %u.%u.%u.%u (%s)\r\n", net.ip[0], net.ip[1], net.ip[2], net.ip[3], state == NET_DHCP ? "DHCP" : "link-local");
        print(line);
      }
    }
    if (net.replies != replies) {
      replies = net.replies;
      if (replies) {
        snprintf(line, sizeof line, "%s at %u.%u.%u.%u answered %lu of %lu\r\n", net.neighbour, net.neighbour_ip[0], net.neighbour_ip[1], net.neighbour_ip[2], net.neighbour_ip[3], (unsigned long)replies, (unsigned long)net.pings);
        print(line);
      }
    }
    HAL_GPIO_WritePin(GPIOB, GPIO_PIN_0, state || (ms / 200) & 1);
    HAL_GPIO_WritePin(GPIOB, GPIO_PIN_7, replies & 1);
    __WFI(); /* until a frame or the next millisecond */
  }
}
#endif
