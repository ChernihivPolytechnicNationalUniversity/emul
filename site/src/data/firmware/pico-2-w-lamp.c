#include <stdio.h>
#include <string.h>
#include "pico/stdlib.h"
#include "pico/cyw43_arch.h"
#include "lwip/tcp.h"

#define WIFI_NAME "emul"
#define WIFI_PASSWORD NULL

static bool lit;

static void set_lamp(bool on) {
    lit = on;
    cyw43_arch_gpio_put(CYW43_WL_GPIO_LED_PIN, on);
}

static err_t on_request(void *unused, struct tcp_pcb *client, struct pbuf *request, err_t error) {
    static char page[640];
    if (!request) return tcp_close(client);
    char start[16] = "";
    pbuf_copy_partial(request, start, sizeof(start) - 1, 0);
    tcp_recved(client, request->tot_len);
    pbuf_free(request);
    if (!strncmp(start, "POST /toggle", 12)) {
        set_lamp(!lit);
        printf("Lamp %s\n", lit ? "on" : "off");
        snprintf(page, sizeof(page), "HTTP/1.1 303 See Other\r\nLocation: /\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    } else {
        snprintf(page, sizeof(page),
            "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nConnection: close\r\n\r\n"
            "<!doctype html><meta name=viewport content='width=device-width'><title>Lamp</title>"
            "<style>body{font-family:sans-serif;text-align:center;padding:2rem}"
            "button{font-size:1.25rem;padding:.75rem 2rem}</style><h1>The lamp is %s</h1>"
            "<form method=post action=/toggle><button>Turn %s</button></form>",
            lit ? "on" : "off", lit ? "off" : "on");
    }
    tcp_write(client, page, strlen(page), TCP_WRITE_FLAG_COPY);
    tcp_output(client);
    return tcp_close(client);
}

static err_t on_client(void *unused, struct tcp_pcb *client, err_t error) {
    if (error != ERR_OK || !client) return ERR_VAL;
    tcp_recv(client, on_request);
    return ERR_OK;
}

int main(void) {
    stdio_init_all();
    if (cyw43_arch_init()) return 1;
    cyw43_arch_enable_sta_mode();
    printf("Joining %s\n", WIFI_NAME);
    while (cyw43_arch_wifi_connect_timeout_ms(WIFI_NAME, WIFI_PASSWORD, CYW43_AUTH_OPEN, 10000)) printf("No luck, trying again\n");

    cyw43_arch_lwip_begin();
    struct tcp_pcb *server = tcp_new();
    tcp_bind(server, IP_ANY_TYPE, 80);
    server = tcp_listen(server);
    tcp_accept(server, on_client);
    cyw43_arch_lwip_end();
    printf("Open http://%s\n", ip4addr_ntoa(netif_ip4_addr(netif_default)));

    while (true) sleep_ms(1000);
}
