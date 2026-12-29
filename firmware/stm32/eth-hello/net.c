/*
 * DHCP, and without a server a link-local address (RFC 3927), so that two boards on one cable reach
 * each other with no router. ARP, ping, a web page on port 80. Every second a board says its name
 * to the whole network over UDP and pings the board it heard last.
 */
#include "net.h"
#include <string.h>

#define NAME_PORT 7777
#define DISCOVERS 3 /* unanswered, one a second, before the link-local address */
#define PROBES 3
#define PROBE_MS 300

Net net;
uint8_t net_out[FRAME_MAX + 2];
static uint8_t server[4], offered[4], neighbour_mac[6];
static int linked, neighbour_known, asked, probes;
static uint32_t now, asked_at, probed_at, said_at;
static uint16_t candidate; /* the last two bytes of the link-local address under test */
static const uint8_t everyone[6] = {255, 255, 255, 255, 255, 255};

static uint16_t get16(const uint8_t *p) { return p[0] << 8 | p[1]; }
static uint32_t get32(const uint8_t *p) { return (uint32_t)get16(p) << 16 | get16(p + 2); }
static void set16(uint8_t *p, uint16_t v) { p[0] = v >> 8; p[1] = v; }
static void set32(uint8_t *p, uint32_t v) { set16(p, v >> 16); set16(p + 2, v); }
static uint32_t add(uint32_t s, const uint8_t *p, uint16_t n) {
  for (; n > 1; n -= 2, p += 2) s += get16(p);
  return n ? s + (p[0] << 8) : s;
}
static uint16_t fold(uint32_t s) { while (s >> 16) s = (s & 0xFFFF) + (s >> 16); return ~s; }

/* Ethernet and IP headers round `n` bytes already at net_out + 34, and off it goes. */
static void send_ip(const uint8_t *to_mac, const uint8_t *to, uint8_t proto, uint16_t n) {
  uint8_t *p = net_out + 14;
  memcpy(net_out, to_mac, 6);
  memcpy(net_out + 6, net.mac, 6);
  set16(net_out + 12, 0x0800);
  memset(p, 0, 20);
  p[0] = 0x45;
  set16(p + 2, 20 + n);
  p[8] = 64;
  p[9] = proto;
  memcpy(p + 12, net.ip, 4);
  memcpy(p + 16, to, 4);
  set16(p + 10, fold(add(0, p, 20)));
  if (proto != 1) { /* the TCP or UDP checksum covers the addresses too */
    uint8_t *sum = p + 20 + (proto == 6 ? 16 : 6);
    set16(sum, 0);
    set16(sum, fold(add(proto + n, p + 12, 8 + n)));
  }
  port_send(34 + n);
}

static void arp_send(uint16_t op, const uint8_t *to_mac, const uint8_t *from, const uint8_t *to) {
  uint8_t *a = net_out + 14;
  memcpy(net_out, to_mac, 6);
  memcpy(net_out + 6, net.mac, 6);
  set16(net_out + 12, 0x0806);
  memset(a, 0, 46); /* up to the shortest frame */
  set16(a, 1); set16(a + 2, 0x0800); a[4] = 6; a[5] = 4; set16(a + 6, op);
  memcpy(a + 8, net.mac, 6);
  if (from) memcpy(a + 14, from, 4);
  if (op == 2) memcpy(a + 18, to_mac, 6);
  memcpy(a + 24, to, 4);
  port_send(60);
}

/* ---- The address ---- */
static void dhcp_send(uint8_t type) {
  uint8_t *u = net_out + 34, *d = u + 8, *o = d + 240, from[4];
  size_t name = strlen(port_board);
  memset(u, 0, 308);
  d[0] = 1; d[1] = 1; d[2] = 6;
  memcpy(d + 4, net.mac + 2, 4); /* transaction id */
  d[10] = 0x80; /* answer by broadcast */
  memcpy(d + 28, net.mac, 6);
  set32(d + 236, 0x63825363);
  *o++ = 53; *o++ = 1; *o++ = type;
  if (type == 3) {
    *o++ = 50; *o++ = 4; memcpy(o, offered, 4); o += 4;
    *o++ = 54; *o++ = 4; memcpy(o, server, 4); o += 4;
  }
  *o++ = 12; *o++ = name; memcpy(o, port_board, name); o += name;
  *o++ = 55; *o++ = 2; *o++ = 1; *o++ = 3;
  *o = 255;
  set16(u, 68); set16(u + 2, 67); set16(u + 4, 308);
  memcpy(from, net.ip, 4);
  memset(net.ip, 0, 4); /* a client without a lease asks from 0.0.0.0 */
  send_ip(everyone, everyone, 17, 308);
  memcpy(net.ip, from, 4);
}

static void dhcp_take(const uint8_t *d, uint16_t n) {
  if (n < 244 || net.state == NET_DHCP || d[0] != 2 || memcmp(d + 4, net.mac + 2, 4) || memcmp(d + 28, net.mac, 6)) return;
  uint8_t type = 0;
  for (uint16_t i = 240; i + 1 < n && d[i] != 255;) {
    if (!d[i]) { i++; continue; }
    if (i + 2 + d[i + 1] > n) return;
    if (d[i] == 53) type = d[i + 2];
    if (d[i] == 54 && d[i + 1] == 4) memcpy(server, d + i + 2, 4);
    i += 2 + d[i + 1];
  }
  if (type == 2) { memcpy(offered, d + 16, 4); dhcp_send(3); }
  if (type == 5) { memcpy(net.ip, d + 16, 4); net.state = NET_DHCP; }
}

static void link_local(uint8_t *to) { to[0] = 169; to[1] = 254; to[2] = 1 + (candidate >> 8) % 254; to[3] = candidate; }

/* ---- The page ---- */
typedef struct { char *at; } Text;
static void say(Text *t, const char *s) { while (*s) *t->at++ = *s++; }
static void number(Text *t, uint32_t v) {
  char d[10];
  int n = 0;
  do d[n++] = '0' + v % 10; while (v /= 10);
  while (n) *t->at++ = d[--n];
}
static void address(Text *t, const uint8_t *a) { for (int i = 0; i < 4; i++) { if (i) say(t, "."); number(t, a[i]); } }

__attribute__((weak)) uint16_t net_page(const char *request, char *to) {
  (void)request;
  Text t = {to};
  say(&t, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\n\r\n<!DOCTYPE html><html><head><title>");
  say(&t, port_board);
  say(&t, "</title></head><body style=\"font-family:sans-serif;text-align:center;padding-top:15vh\"><h1>Hello, World!</h1><p>");
  say(&t, port_board); say(&t, ", "); say(&t, port_controller); say(&t, " Ethernet</p><p>");
  if (net.neighbour[0]) {
    say(&t, "Neighbour: "); say(&t, net.neighbour); say(&t, ", "); address(&t, net.neighbour_ip);
    say(&t, ", answered "); number(&t, net.replies); say(&t, " of "); number(&t, net.pings); say(&t, " pings");
  } else say(&t, "No other board heard yet");
  say(&t, "</p></body></html>");
  return t.at - to;
}

/* One request, one segment of answer: nothing to remember between the segments. */
static void tcp_take(const uint8_t *in, const uint8_t *t, uint16_t n) {
  uint16_t head = (t[12] >> 4) * 4;
  uint8_t flags = t[13];
  if (head < 20 || head > n || flags & 4) return;
  uint16_t size = n - head, body = 0, own = 20;
  uint8_t *o = net_out + 34, reply = 0x10;
  uint32_t seq = get32(t + 8), ack = get32(t + 4) + size;
  if (get16(t + 2) != 80) { reply = 0x14; ack += (flags & 3) != 0; }
  else if (flags & 2) { reply = 0x12; seq = 0x4E500000 + now; ack++; own = 24; }
  else if (size) {
    if (size >= 4 && !memcmp(t + n - 4, "\r\n\r\n", 4)) { reply = 0x19; body = net_page((const char *)t + head, (char *)o + own); }
    if (flags & 1) ack++;
  } else if (flags & 1) ack++;
  else return;
  memset(o, 0, own);
  set16(o, get16(t + 2));
  set16(o + 2, get16(t));
  set32(o + 4, seq);
  set32(o + 8, ack);
  o[12] = own << 2;
  o[13] = reply;
  set16(o + 14, 1024);
  if (own == 24) set32(o + 20, 0x02040400); /* segments of up to 1024 bytes */
  send_ip(in + 6, in + 26, 6, own + body);
}

/* ---- The neighbour ---- */
static void name_send(void) {
  uint8_t *u = net_out + 34;
  uint16_t n = 8 + strlen(port_board);
  set16(u, NAME_PORT); set16(u + 2, NAME_PORT); set16(u + 4, n);
  memcpy(u + 8, port_board, n - 8);
  send_ip(everyone, everyone, 17, n);
}
static void name_take(const uint8_t *from, const char *name, uint16_t n) {
  if (n >= sizeof net.neighbour) n = sizeof net.neighbour - 1;
  if (memcmp(net.neighbour_ip, from, 4)) neighbour_known = net.pings = net.replies = 0;
  memcpy(net.neighbour, name, n);
  net.neighbour[n] = 0;
  memcpy(net.neighbour_ip, from, 4);
  net.heard = now;
}
static void neighbour_ping(void) {
  uint8_t *p = net_out + 34;
  if (!neighbour_known) return arp_send(1, everyone, net.ip, net.neighbour_ip);
  memset(p, 0, 40);
  p[0] = 8;
  set16(p + 4, 0x4E50);
  set16(p + 6, ++net.pings);
  set16(p + 2, fold(add(0, p, 40)));
  send_ip(neighbour_mac, net.neighbour_ip, 1, 40);
}

/* ---- Frames in ---- */
static void arp_take(const uint8_t *in) {
  const uint8_t *a = in + 14;
  if (net.state != NET_DHCP && probes) { /* someone has the address under test, or tests it too */
    uint8_t mine[4];
    link_local(mine);
    if (memcmp(a + 8, net.mac, 6) && (!memcmp(a + 14, mine, 4) || (get16(a + 6) == 1 && !get32(a + 14) && !memcmp(a + 24, mine, 4)))) {
      candidate = candidate * 31 + 7;
      probes = 0;
    }
  }
  if (!net.state) return;
  if (get16(a + 6) == 1 && !memcmp(a + 24, net.ip, 4)) {
    uint8_t to_mac[6], to[4];
    memcpy(to_mac, a + 8, 6);
    memcpy(to, a + 14, 4);
    arp_send(2, to_mac, net.ip, to);
  }
  if (get16(a + 6) == 2 && !memcmp(a + 14, net.neighbour_ip, 4)) { memcpy(neighbour_mac, a + 8, 6); neighbour_known = 1; }
}

void net_take(const uint8_t *in, uint16_t n, uint32_t ms) {
  now = ms;
  if (n < 42) return;
  if (get16(in + 12) == 0x0806) return arp_take(in);
  const uint8_t *p = in + 14, *data = p + 20;
  uint16_t total = get16(p + 2), size = total - 20;
  if (get16(in + 12) != 0x0800 || p[0] != 0x45 || total < 28 || total > n - 14 || get16(p + 6) & 0x3FFF) return;
  if (p[9] == 17 && get16(data + 2) == 68) dhcp_take(data + 8, size - 8);
  if (!net.state) return;
  if (p[9] == 17 && get16(data + 2) == NAME_PORT && memcmp(p + 12, net.ip, 4)) name_take(p + 12, (const char *)data + 8, size - 8);
  if (memcmp(p + 16, net.ip, 4)) return;
  if (p[9] == 1 && data[0] == 8) {
    memcpy(net_out + 34, data, size);
    net_out[34] = 0;
    set16(net_out + 36, 0);
    set16(net_out + 36, fold(add(0, net_out + 34, size)));
    send_ip(in + 6, p + 12, 1, size);
  }
  if (p[9] == 1 && data[0] == 0 && get16(data + 4) == 0x4E50 && !memcmp(p + 12, net.neighbour_ip, 4)) net.replies++;
  if (p[9] == 6 && size >= 20) tcp_take(in, data, size);
}

void net_init(const uint8_t mac[6]) {
  memcpy(net.mac, mac, 6);
  candidate = mac[4] << 8 | mac[5];
}

void net_poll(uint32_t ms, int link) {
  now = ms;
  if (link && !linked) { /* a cable again, maybe to another network: everything anew */
    net.state = NET_NONE;
    memset(net.ip, 0, 4);
    memset(net.neighbour_ip, 0, 4);
    net.neighbour[0] = 0;
    asked = probes = 0;
    asked_at = ms - 10000;
  }
  linked = link;
  if (!link) return;
  if (net.state != NET_DHCP && ms - asked_at >= (net.state ? 10000 : 1000)) { asked_at = ms; asked++; dhcp_send(1); }
  if (!net.state && asked > DISCOVERS && ms - probed_at >= PROBE_MS) {
    uint8_t mine[4];
    link_local(mine);
    probed_at = ms;
    if (probes++ < PROBES) arp_send(1, everyone, 0, mine);
    else { memcpy(net.ip, mine, 4); net.state = NET_LINK_LOCAL; probes = 0; arp_send(1, everyone, net.ip, net.ip); }
  }
  if (net.state && ms - said_at >= 1000) {
    said_at = ms;
    name_send();
    if (net.neighbour[0] && ms - net.heard < 3000) neighbour_ping();
  }
}
