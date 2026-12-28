/*
 * Netduino Plus 2: ENC28J60 on SPI1, SCK PA5, MOSI PA7, MISO PB4, CS PC8, INT PA4, RESET PD2,
 * power PC15 (low = on), 25 MHz from MCO1 PA8.
 *
 *   LED (blue, PA10)  blinks until the board has an address; then lit, and with a neighbour it
 *                     turns over with every answered ping
 *   ACT (green)       the ENC28J60's own light, blinks with every frame
 */
#ifdef STM32F405xx
#include "stm32f4xx_hal.h"
#include "net.h"

const char *const port_board = "Netduino Plus 2", *const port_controller = "ENC28J60";

#define REG(a) (*(volatile uint32_t *)(a))
#define PA 0x40020000u
#define PB 0x40020400u
#define PC 0x40020800u
#define PD 0x40020C00u
#define SPI 0x40013000u

static void mode(uint32_t port, int pin, uint32_t m) { REG(port) = (REG(port) & ~(3u << 2 * pin)) | m << 2 * pin; }
static void alt(uint32_t port, int pin, uint32_t af) {
  uint32_t r = port + 0x20 + (pin > 7 ? 4 : 0), s = 4 * (pin & 7);
  REG(r) = (REG(r) & ~(15u << s)) | af << s;
  REG(port + 8) |= 3u << 2 * pin;
  mode(port, pin, 2);
}
static void put(uint32_t port, int pin, int on) { REG(port + 0x18) = 1u << (on ? pin : pin + 16); }

/* ---- ENC28J60 ---- */
/* Register: address | bank << 5 | 0x80 for MAC and MII registers (one dummy byte on a read). */
#define AT(b, a) ((b) << 5 | (a))
enum {
  ERDPT = AT(0, 0x00), EWRPT = AT(0, 0x02), ETXST = AT(0, 0x04), ETXND = AT(0, 0x06), ERXST = AT(0, 0x08), ERXND = AT(0, 0x0A), ERXRDPT = AT(0, 0x0C),
  EPKTCNT = AT(1, 0x19), MACON1 = 0x80 | AT(2, 0x00), MACON3 = 0x80 | AT(2, 0x02), MACON4 = 0x80 | AT(2, 0x03), MABBIPG = 0x80 | AT(2, 0x04),
  MAIPG = 0x80 | AT(2, 0x06), MAMXFL = 0x80 | AT(2, 0x0A), MICMD = 0x80 | AT(2, 0x12), MIREGADR = 0x80 | AT(2, 0x14), MIWR = 0x80 | AT(2, 0x16), MIRD = 0x80 | AT(2, 0x18),
  MAADR5 = 0x80 | AT(3, 0x00), MAADR6 = 0x80 | AT(3, 0x01), MAADR3 = 0x80 | AT(3, 0x02), MAADR4 = 0x80 | AT(3, 0x03), MAADR1 = 0x80 | AT(3, 0x04), MAADR2 = 0x80 | AT(3, 0x05),
  MISTAT = 0x80 | AT(3, 0x0A), EIE = 0x1B, ESTAT = 0x1D, ECON2 = 0x1E, ECON1 = 0x1F,
};
#define RX_END 0x19FF
#define TX_START 0x1A00

static uint8_t spi(uint8_t v) {
  *(volatile uint8_t *)(SPI + 0x0C) = v;
  while (!(REG(SPI + 8) & 1)) {}
  return *(volatile uint8_t *)(SPI + 0x0C);
}
static void cs(int on) {
  if (!on) while (REG(SPI + 8) & 0x80) {}
  put(PC, 8, !on);
}
static void op(uint8_t code, uint8_t reg, uint8_t v) { cs(1); spi(code | (reg & 0x1F)); spi(v); cs(0); }
static void bank(uint8_t reg) {
  static uint8_t now;
  uint8_t b = reg >> 5 & 3;
  if ((reg & 0x1F) >= 0x1B || b == now) return;
  op(0xA0, ECON1, 3);
  op(0x80, ECON1, b);
  now = b;
}
static uint8_t rd(uint8_t reg) {
  bank(reg);
  cs(1);
  spi(reg & 0x1F);
  if (reg & 0x80) spi(0);
  uint8_t v = spi(0);
  cs(0);
  return v;
}
static void wr(uint8_t reg, uint8_t v) { bank(reg); op(0x40, reg, v); }
static void wr16(uint8_t reg, uint16_t v) { wr(reg, v & 0xFF); wr(reg + 1, v >> 8); }
static void phy(uint8_t reg, uint16_t v) { wr(MIREGADR, reg); wr16(MIWR, v); while (rd(MISTAT) & 1) {} }

/* PHSTAT2.LSTAT: a cable that leads somewhere. */
static int link(void) {
  wr(MIREGADR, 0x11);
  wr(MICMD, 1);
  while (rd(MISTAT) & 1) {}
  wr(MICMD, 0);
  return rd(MIRD + 1) >> 2 & 1;
}

static uint8_t mac[6] = {0x02, 0x4E, 0x50, 0, 0, 0};
static uint8_t in[1536];
static uint16_t next;

static void enc_init(void) {
  put(PC, 15, 0); /* power on */
  HAL_Delay(10);
  put(PD, 2, 1); /* out of reset */
  HAL_Delay(2);
  while (!(rd(ESTAT) & 1)) {}
  wr16(ERXST, 0);
  wr16(ERXND, RX_END);
  wr16(ERXRDPT, RX_END);
  wr(MACON1, 0x0D);  /* receive, obey pause frames */
  wr(MACON3, 0x32);  /* pad to 60 bytes, append the CRC, check lengths, half duplex */
  wr(MACON4, 0x40);
  wr(MABBIPG, 0x12);
  wr16(MAIPG, 0x0C12);
  wr16(MAMXFL, 1518);
  wr(MAADR1, mac[0]); wr(MAADR2, mac[1]); wr(MAADR3, mac[2]); wr(MAADR4, mac[3]); wr(MAADR5, mac[4]); wr(MAADR6, mac[5]);
  phy(0x10, 0x0100); /* PHCON2: no half-duplex loopback */
  phy(0x14, 0x3476); /* PHLCON: LEDB (ACT) shows traffic both ways, stretched to 70 ms */
  wr(EIE, 0xC0);      /* INT goes low while a frame waits */
  op(0x80, ECON1, 4); /* RXEN */
}

void port_send(uint16_t n) {
  uint32_t from = HAL_GetTick();
  while (rd(ECON1) & 8 && HAL_GetTick() - from < 20) {}
  op(0x80, ECON1, 0x80); /* errata 12: reset the transmit logic before each frame */
  op(0xA0, ECON1, 0x80);
  wr16(ETXST, TX_START);
  wr16(EWRPT, TX_START);
  cs(1);
  spi(0x7A);
  spi(0); /* per-packet control: as MACON3 says */
  for (uint16_t i = 0; i < n; i++) spi(net_out[i]);
  cs(0);
  wr16(ETXND, TX_START + n);
  op(0x80, ECON1, 8);
}

static uint16_t enc_receive(void) {
  if (!rd(EPKTCNT)) return 0;
  uint8_t h[6];
  wr16(ERDPT, next);
  cs(1);
  spi(0x3A);
  for (int i = 0; i < 6; i++) h[i] = spi(0);
  uint16_t n = (h[2] | h[3] << 8) - 4;
  if (n > sizeof in) n = 0;
  for (uint16_t i = 0; i < n; i++) in[i] = spi(0);
  cs(0);
  next = h[0] | h[1] << 8;
  wr16(ERXRDPT, next ? next - 1 : RX_END); /* errata 14: must be odd */
  op(0x80, ECON2, 0x40);
  return h[4] & 0x80 ? n : 0;
}

int main(void) {
  HAL_Init();
  /* HSE: the 25 MHz crystal, for the core and, over MCO1, for the ENC28J60. */
  __HAL_RCC_HSE_CONFIG(RCC_HSE_ON);
  while (!__HAL_RCC_GET_FLAG(RCC_FLAG_HSERDY)) {}
  __HAL_RCC_SYSCLK_CONFIG(RCC_SYSCLKSOURCE_HSE);
  while (__HAL_RCC_GET_SYSCLK_SOURCE() != RCC_SYSCLKSOURCE_STATUS_HSE) {}
  __HAL_RCC_MCO1_CONFIG(RCC_MCO1SOURCE_HSE, RCC_MCODIV_1);
  SystemCoreClockUpdate();
  HAL_InitTick(TICK_INT_PRIORITY);
  RCC->AHB1ENR |= 15; /* GPIOA to GPIOD */
  __HAL_RCC_SPI1_CLK_ENABLE();

  put(PC, 15, 1); put(PC, 8, 1); put(PD, 2, 0); put(PA, 10, 1);
  mode(PC, 15, 1); mode(PC, 8, 1); mode(PD, 2, 1); mode(PA, 10, 1);
  alt(PA, 8, 0); alt(PA, 5, 5); alt(PA, 7, 5); alt(PB, 4, 5);
  REG(SPI) = 0x034C; /* master, mode 0, 6.25 MHz */

  /* Each chip has an identity of its own, so two boards on one network do not clash. */
  uint32_t id = HAL_GetUIDw0() * 31 + HAL_GetUIDw1() * 17 + HAL_GetUIDw2();
  id ^= id >> 16;
  mac[3] = id >> 16; mac[4] = id >> 8; mac[5] = id;
  net_init(mac);
  enc_init();

  uint32_t looked = 0, checked = 0;
  int linked = 0;
  for (;;) {
    uint32_t ms = HAL_GetTick();
    /* INT (PA4) says when a frame waits; errata 6: it may miss one, so the count is read now and then too. */
    if (!(REG(PA + 0x10) & 1u << 4) || ms - looked >= 50) { looked = ms; net_take(in, enc_receive(), ms); }
    if (ms - checked >= 250) { checked = ms; linked = link(); }
    net_poll(ms, linked);
    put(PA, 10, net.state ? !(net.replies & 1) : (ms / 200) & 1);
    __WFI(); /* until the next millisecond */
  }
}
#endif
