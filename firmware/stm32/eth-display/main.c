/*
 * Olimex STM32-E407: a parking display on the network. An HC-SR04 on PD15 (TRIG) and PD13 (ECHO, a 5 V
 * tolerant input), a 1602 LCD with an I2C backpack on D1 (SCL, PB6) and D0 (SDA, PB7), and the STM32's own
 * Ethernet MAC on ST's HAL with the board's LAN8710A over RMII (schematic Rev. F).
 * net.c is the network: DHCP, ARP, ping and TCP.
 *
 *   LCD         line 1 how the board gets on the network, then a greeting or the text sent from the page; line 2 the distance and a bar
 *   LED (PC13)  blinks until the router gives the board an address, then stays lit
 *   web page    the distance and a field for the text
 *   USB_OTG1    the log, on a serial port of its own (log.c)
 */
#include "stm32f4xx_hal.h"
#include "log.h"
#include "net.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define PHY 0           /* the LAN8710A's address on MDIO */
#define PHY_SPECIAL 31  /* PHYSCSR: what the two ends agreed on */
#define MEASURE_MS 100
#define STAGE_MS 1000   /* how long each line of the start stays readable */
#define NO_ECHO_US 30000

const char *const port_board = "Olimex STM32-E407", *const port_controller = "LAN8710A";

static ETH_HandleTypeDef heth;
static ETH_DMADescTypeDef rx_ring[ETH_RX_DESC_CNT], tx_ring[ETH_TX_DESC_CNT];

/* One buffer more than the ring holds: the one being read. */
#define BUFFERS (ETH_RX_DESC_CNT + 1)
static uint8_t buffers[BUFFERS][1536] __attribute__((aligned(4)));
static uint8_t taken[BUFFERS];
static uint16_t rx_size;

static unsigned millimetres; /* 0: nothing in range */

static void fail(void) { for (;;) {} }

/* The distance once a second, if it moved by a centimetre or more. */
static void log_distance(uint32_t ms) {
  static uint32_t said_at;
  static unsigned said = ~0u;
  if (ms - said_at < 1000 || (said != ~0u && !said == !millimetres && abs((int)(millimetres - said)) < 10)) return;
  said_at = ms;
  said = millimetres;
  if (said) say("Distance %u.%u cm", said / 10, said % 10); else say("Distance: no echo");
}

/* ---- The page ---- */
static char message[17]; /* what the page wants on the display */

static int digit(char c) { return c >= '0' && c <= '9' ? c - '0' : c >= 'A' && c <= 'F' ? c - 'A' + 10 : 0; }

/* The text of the form, /?t=..., where the browser writes a space as + and most signs as %XX. */
static void take_message(const char *from) {
  int n = 0;
  for (; *from != ' ' && n < 16; from++) {
    char c = *from == '+' ? ' ' : *from;
    if (c == '%') { c = digit(from[1]) << 4 | digit(from[2]); from += 2; }
    if (c >= ' ' && c < 127) message[n++] = c;
  }
  message[n] = 0;
}

uint16_t net_page(const char *request, char *to) {
  if (!strncmp(request, "GET /?t=", 8)) {
    take_message(request + 8);
    say("LCD text \"%s\"", message);
  } else say("Page opened");
  return sprintf(to,
    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\n\r\n"
    "<!DOCTYPE html><html><head><title>Parking display</title></head><body>"
    "<h1>%u.%u cm</h1>"
    "<p><meter min=\"0\" max=\"400\" value=\"%u\"></meter> <a href=\"/\">Refresh</a></p>"
    "<form><input name=\"t\" maxlength=\"16\" placeholder=\"Text for the LCD\"> <button>Send</button></form>"
    "</body></html>", millimetres / 10, millimetres % 10, millimetres / 10);
}

/* ---- The display ---- */
/* An HD44780 in 4-bit mode behind a PCF8574 at 0x27, on I2C1 at 100 kHz. The expander's P0 is RS, P2 is E, P3 the
 * backlight and P4-P7 are D4-D7; a nibble goes in as E falls. */
#define COLUMNS 16
#define BAR_AT 7
#define BAR_CM 200 /* the bar is empty from here on and full at the sensor */
static I2C_HandleTypeDef hi2c1;
static char wanted[2][COLUMNS], shown[2][COLUMNS];

void HAL_I2C_MspInit(I2C_HandleTypeDef *h) {
  GPIO_InitTypeDef pin = {.Pin = GPIO_PIN_6 | GPIO_PIN_7, .Mode = GPIO_MODE_AF_OD, .Speed = GPIO_SPEED_FREQ_HIGH, .Alternate = GPIO_AF4_I2C1};
  (void)h;
  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_I2C1_CLK_ENABLE();
  HAL_GPIO_Init(GPIOB, &pin); /* the backpack pulls both lines up to 5 V, which these pins take */
}
static void nibbles(uint8_t rs, uint8_t first, int second) {
  uint8_t a = first << 4 | 8 | rs, b = second << 4 | 8 | rs, bytes[] = {a, a | 4, a, b, b | 4, b};
  HAL_I2C_Master_Transmit(&hi2c1, 0x27 << 1, bytes, second < 0 ? 3 : 6, 10);
}
static void lcd(uint8_t rs, uint8_t value) { nibbles(rs, value >> 4, value & 15); }

static void lcd_start(void) {
  hi2c1.Instance = I2C1;
  hi2c1.Init = (I2C_InitTypeDef){.ClockSpeed = 100000, .DutyCycle = I2C_DUTYCYCLE_2, .AddressingMode = I2C_ADDRESSINGMODE_7BIT};
  if (HAL_I2C_Init(&hi2c1) != HAL_OK) fail();
  HAL_Delay(50);
  nibbles(0, 3, -1); HAL_Delay(5);
  nibbles(0, 3, -1); HAL_Delay(1);
  nibbles(0, 3, -1); HAL_Delay(1);
  nibbles(0, 2, -1);                     /* 4 bits from here on */
  lcd(0, 0x28); lcd(0, 0x0C);            /* two lines; on, no cursor */
  lcd(0, 0x01); HAL_Delay(2);            /* clear */
  lcd(0, 0x40);                          /* characters 1-5: a cell with that many columns full */
  for (int n = 0; n < 6; n++) for (int row = 0; row < 8; row++) lcd(1, 0x1F << (5 - n) & 0x1F);
  memset(wanted, ' ', sizeof wanted);
  memset(shown, ' ', sizeof shown);
}

/* Puts up to four changed characters on the glass, so that the network never waits long. */
static void lcd_refresh(void) {
  int left = 4;
  for (int line = 0; line < 2; line++) for (int i = 0; i < COLUMNS; i++) {
    if (wanted[line][i] == shown[line][i]) continue;
    if (!left--) return;
    lcd(0, 0x80 | line << 6 | i);
    lcd(1, shown[line][i] = wanted[line][i]);
  }
}
static void lcd_text(int line, const char *text) {
  int n = strlen(text);
  for (int i = 0; i < COLUMNS; i++) wanted[line][i] = i < n ? text[i] : ' ';
}

/* Line 1: the start, the network, the address got, then a greeting or the text from the page. Line 2: the distance and a bar that grows as it shrinks. */
static void lcd_draw(uint32_t ms, int link) {
  char text[24];
  static uint32_t online;
  if (ms < STAGE_MS) lcd_text(0, "Boot...");
  else if (!link || !net.state || ms < 2 * STAGE_MS) {
    online = ms;
    lcd_text(0, ms / 400 % 2 ? "Connect to LAN.." : "Connect to LAN.");
  } else if (ms - online < 2 * STAGE_MS) {
    sprintf(text, "%u.%u.%u.%u", net.ip[0], net.ip[1], net.ip[2], net.ip[3]);
    lcd_text(0, text);
  } else lcd_text(0, message[0] ? message : "Hello Emul");
  unsigned cm = (millimetres + 5) / 10, columns = millimetres && cm < BAR_CM ? (BAR_CM - cm) * (COLUMNS - BAR_AT) * 5 / BAR_CM : 0;
  if (millimetres) sprintf(text, "%3u cm", cm); else strcpy(text, "No echo");
  lcd_text(1, text);
  for (int i = BAR_AT; i < COLUMNS && columns; i++) {
    unsigned full = columns > 5 ? 5 : columns;
    wanted[1][i] = full;
    columns -= full;
  }
}

/* ---- The sensor ---- */
/* A pulse of 10 us or more on TRIG; ECHO then stays high for as long as the sound was away: 5.8 us a millimetre. */
static void measure(void) {
  uint32_t from = DWT->CYCCNT;
  HAL_GPIO_WritePin(GPIOD, GPIO_PIN_15, GPIO_PIN_SET);
  while (DWT->CYCCNT - from < 12 * 168) {}
  HAL_GPIO_WritePin(GPIOD, GPIO_PIN_15, GPIO_PIN_RESET);
  from = DWT->CYCCNT;
  while (!HAL_GPIO_ReadPin(GPIOD, GPIO_PIN_13)) if (DWT->CYCCNT - from > 2000 * 168) { millimetres = 0; return; }
  from = DWT->CYCCNT;
  while (HAL_GPIO_ReadPin(GPIOD, GPIO_PIN_13)) if (DWT->CYCCNT - from > NO_ECHO_US * 168) { millimetres = 0; return; }
  millimetres = (DWT->CYCCNT - from) / 168 * 10 / 58;
}

/* ---- The driver net.c sends through ---- */
void HAL_ETH_RxAllocateCallback(uint8_t **buff) {
  *buff = NULL;
  for (int i = 0; i < BUFFERS && !*buff; i++) if (!taken[i]) { taken[i] = 1; *buff = buffers[i]; }
}
void HAL_ETH_RxLinkCallback(void **start, void **end, uint8_t *buff, uint16_t length) {
  *start = *end = buff;
  rx_size = length;
}
void ETH_IRQHandler(void) { HAL_ETH_IRQHandler(&heth); }

void HAL_ETH_MspInit(ETH_HandleTypeDef *h) {
  GPIO_InitTypeDef pin = {.Mode = GPIO_MODE_AF_PP, .Speed = GPIO_SPEED_FREQ_VERY_HIGH, .Alternate = GPIO_AF11_ETH};
  (void)h;
  __HAL_RCC_ETH_CLK_ENABLE();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOC_CLK_ENABLE();
  __HAL_RCC_GPIOG_CLK_ENABLE();
  pin.Pin = GPIO_PIN_1 | GPIO_PIN_2 | GPIO_PIN_7; HAL_GPIO_Init(GPIOA, &pin);    /* REF_CLK, MDIO, CRS_DV */
  pin.Pin = GPIO_PIN_1 | GPIO_PIN_4 | GPIO_PIN_5; HAL_GPIO_Init(GPIOC, &pin);    /* MDC, RXD0, RXD1 */
  pin.Pin = GPIO_PIN_11 | GPIO_PIN_13 | GPIO_PIN_14; HAL_GPIO_Init(GPIOG, &pin); /* TX_EN, TXD0, TXD1 */
  HAL_NVIC_SetPriority(ETH_IRQn, 5, 0);
  HAL_NVIC_EnableIRQ(ETH_IRQn);
}

void port_send(uint16_t n) {
  ETH_BufferTypeDef buffer = {.buffer = net_out, .len = n};
  ETH_TxPacketConfigTypeDef packet = {.Attributes = ETH_TX_PACKETS_FEATURES_CSUM | ETH_TX_PACKETS_FEATURES_CRCPAD, .Length = n, .TxBuffer = &buffer,
    .ChecksumCtrl = ETH_CHECKSUM_IPHDR_PAYLOAD_INSERT_PHDR_CALC, .CRCPadCtrl = ETH_CRC_PAD_INSERT, .pData = net_out};
  if (heth.gState != HAL_ETH_STATE_STARTED) return;
  HAL_ETH_Transmit(&heth, &packet, 20);
  HAL_ETH_ReleaseTxPacket(&heth);
}

/* The status register is read twice: it holds a loss of the link until read. 0 without a link. */
static uint32_t phy_link(void) {
  uint32_t status = 0, mode = 0;
  HAL_ETH_ReadPHYRegister(&heth, PHY, PHY_BSR, &status);
  HAL_ETH_ReadPHYRegister(&heth, PHY, PHY_BSR, &status);
  if (!(status & PHY_LINKED_STATUS)) return 0;
  HAL_ETH_ReadPHYRegister(&heth, PHY, PHY_SPECIAL, &mode);
  return mode & 0x1000 ? mode & 0x1C : 0;
}
static void link_changed(uint32_t mode) {
  if (!mode) { HAL_ETH_Stop_IT(&heth); say("Link down"); return; }
  ETH_MACConfigTypeDef mac;
  HAL_ETH_GetMACConfig(&heth, &mac);
  mac.Speed = mode & 8 ? ETH_SPEED_100M : ETH_SPEED_10M;
  mac.DuplexMode = mode & 16 ? ETH_FULLDUPLEX_MODE : ETH_HALFDUPLEX_MODE;
  HAL_ETH_SetMACConfig(&heth, &mac);
  HAL_ETH_Start_IT(&heth);
  say("Link up, %s Mbit/s %s duplex", mode & 8 ? "100" : "10", mode & 16 ? "full" : "half");
}

/* 168 MHz from the board's 12 MHz crystal. */
static void clocks(void) {
  RCC_OscInitTypeDef osc = {.OscillatorType = RCC_OSCILLATORTYPE_HSE, .HSEState = RCC_HSE_ON,
    .PLL = {.PLLState = RCC_PLL_ON, .PLLSource = RCC_PLLSOURCE_HSE, .PLLM = 12, .PLLN = 336, .PLLP = RCC_PLLP_DIV2, .PLLQ = 7}};
  RCC_ClkInitTypeDef clk = {.ClockType = RCC_CLOCKTYPE_HCLK | RCC_CLOCKTYPE_SYSCLK | RCC_CLOCKTYPE_PCLK1 | RCC_CLOCKTYPE_PCLK2,
    .SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK, .AHBCLKDivider = RCC_SYSCLK_DIV1, .APB1CLKDivider = RCC_HCLK_DIV4, .APB2CLKDivider = RCC_HCLK_DIV2};
  __HAL_RCC_PWR_CLK_ENABLE();
  __HAL_PWR_VOLTAGESCALING_CONFIG(PWR_REGULATOR_VOLTAGE_SCALE1);
  if (HAL_RCC_OscConfig(&osc) != HAL_OK || HAL_RCC_ClockConfig(&clk, FLASH_LATENCY_5) != HAL_OK) fail();
}

static void pins(void) {
  GPIO_InitTypeDef led = {.Pin = GPIO_PIN_13, .Mode = GPIO_MODE_OUTPUT_PP}, trig = {.Pin = GPIO_PIN_15, .Mode = GPIO_MODE_OUTPUT_PP}, echo = {.Pin = GPIO_PIN_13, .Mode = GPIO_MODE_INPUT};
  __HAL_RCC_GPIOC_CLK_ENABLE();
  __HAL_RCC_GPIOD_CLK_ENABLE();
  HAL_GPIO_Init(GPIOC, &led);
  HAL_GPIO_Init(GPIOD, &trig);
  HAL_GPIO_Init(GPIOD, &echo);
}

int main(void) {
  HAL_Init();
  clocks();
  pins();
  log_start();
  say("%s, %lu MHz", port_board, (unsigned long)(HAL_RCC_GetSysClockFreq() / 1000000));
  lcd_start();
  say("LCD ready");
  CoreDebug->DEMCR |= CoreDebug_DEMCR_TRCENA_Msk; /* the cycle counter measures the echo */
  DWT->CTRL |= DWT_CTRL_CYCCNTENA_Msk;

  /* A locally administered address made of the chip's unique number. */
  uint32_t id = HAL_GetUIDw0() * 31 + HAL_GetUIDw1() * 17 + HAL_GetUIDw2();
  id ^= id >> 16;
  static uint8_t mac[6] = {0x02, 0x4E, 0x55};
  mac[3] = id >> 16; mac[4] = id >> 8; mac[5] = id;
  heth.Instance = ETH;
  heth.Init = (ETH_InitTypeDef){.MACAddr = mac, .MediaInterface = HAL_ETH_RMII_MODE, .TxDesc = tx_ring, .RxDesc = rx_ring, .RxBuffLen = 1536};
  if (HAL_ETH_Init(&heth) != HAL_OK) { say("No Ethernet: %s does not answer", port_controller); fail(); }
  say("Ethernet ready, %s", port_controller);
  net_init(mac);

  uint32_t mode = 0, checked = 0, measured = 0;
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
      if (state) say("Address %u.%u.%u.%u from %s", net.ip[0], net.ip[1], net.ip[2], net.ip[3], state == NET_DHCP ? "DHCP" : "the board itself");
    }
    if (ms - measured >= MEASURE_MS) { measured = ms; measure(); lcd_draw(ms, mode != 0); log_distance(ms); }
    lcd_refresh();
    HAL_GPIO_WritePin(GPIOC, GPIO_PIN_13, net.state || (ms / 200) & 1 ? GPIO_PIN_RESET : GPIO_PIN_SET); /* low lights it */
    log_poll();
    HAL_Delay(1);
  }
}
