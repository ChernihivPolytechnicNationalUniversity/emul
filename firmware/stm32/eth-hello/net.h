/* A minimal IPv4 host on one Ethernet port, the same on every board. The driver of the board's controller is below it. */
#pragma once
#include <stdint.h>

/* ---- What the driver gives ---- */
#define FRAME_MAX 1514
/* The frame to send is built here. */
extern uint8_t net_out[FRAME_MAX + 2];
void port_send(uint16_t n);
extern const char *const port_board, *const port_controller;

/* ---- What the driver calls ---- */
void net_init(const uint8_t mac[6]);
void net_take(const uint8_t *frame, uint16_t n, uint32_t ms);
/* At least every 50 ms. `link`: the cable leads somewhere. */
void net_poll(uint32_t ms, int link);
/* The answer to an HTTP request, up to 1400 bytes, and its length. net.c has a greeting; the driver may have its own. */
uint16_t net_page(const char *request, char *to);

enum { NET_NONE, NET_LINK_LOCAL, NET_DHCP };
typedef struct {
  int state;              /* where the address is from */
  uint8_t mac[6], ip[4];
  char neighbour[32];     /* the board heard last, "" before any */
  uint8_t neighbour_ip[4];
  uint32_t heard;         /* when, ms */
  uint32_t pings, replies; /* to the neighbour, and its answers */
} Net;
extern Net net;
