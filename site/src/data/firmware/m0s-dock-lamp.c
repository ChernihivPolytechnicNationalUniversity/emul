#include <stdbool.h>
#include <stdio.h>
#include <string.h>
#include "FreeRTOS.h"
#include "task.h"
#include "async_event.h"
#include "bflb_gpio.h"
#include "lwip/sockets.h"
#include "wifi_mgmr.h"
#include "wifi_mgmr_ext.h"

#define WIFI_NAME "emul"
#define WIFI_PASSWORD NULL
#define LAMP GPIO_PIN_27

static struct bflb_device_s *gpio;
static volatile bool online;
static bool lit;

static void on_wifi(async_input_event_t event, void *unused)
{
    if (event->code == CODE_WIFI_ON_GOT_IP) online = true;
    if (event->code == CODE_WIFI_ON_DISCONNECT) online = false;
}

static void set_lamp(bool on)
{
    lit = on;
    if (on) bflb_gpio_reset(gpio, LAMP);
    else bflb_gpio_set(gpio, LAMP);
}

static void answer(int client)
{
    static char request[1024];
    static char page[640];
    int length = recv(client, request, sizeof(request) - 1, 0);
    if (length <= 0) return;
    request[length] = 0;
    if (!strncmp(request, "POST /toggle", 12)) {
        set_lamp(!lit);
        printf("Lamp %s\r\n", lit ? "on" : "off");
        static const char seen[] = "HTTP/1.1 303 See Other\r\nLocation: /\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        send(client, seen, sizeof(seen) - 1, 0);
        return;
    }
    int size = snprintf(page, sizeof(page),
        "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nConnection: close\r\n\r\n"
        "<!doctype html><meta name=viewport content='width=device-width'><title>Lamp</title>"
        "<style>body{font-family:sans-serif;text-align:center;padding:2rem}"
        "button{font-size:1.25rem;padding:.75rem 2rem}</style><h1>The lamp is %s</h1>"
        "<form method=post action=/toggle><button>Turn %s</button></form>",
        lit ? "on" : "off", lit ? "off" : "on");
    send(client, page, size, 0);
}

static void serve(void)
{
    struct sockaddr_in here = { .sin_family = AF_INET, .sin_port = htons(80), .sin_addr.s_addr = INADDR_ANY };
    int server = socket(AF_INET, SOCK_STREAM, 0);
    bind(server, (struct sockaddr *)&here, sizeof(here));
    listen(server, 2);
    for (;;) {
        int client = accept(server, NULL, NULL);
        if (client < 0) continue;
        answer(client);
        shutdown(client, SHUT_WR);
        close(client);
    }
}

static void lamp(void *unused)
{
    async_register_event_filter(EV_WIFI, on_wifi, NULL);
    while (!wifi_mgmr_is_ready()) vTaskDelay(pdMS_TO_TICKS(50));
    printf("Joining %s\r\n", WIFI_NAME);
    wifi_sta_connect(WIFI_NAME, WIFI_PASSWORD, NULL, NULL, 1, 0, 0, 1);
    while (!online) vTaskDelay(pdMS_TO_TICKS(100));
    uint32_t address, mask, gateway, dns;
    wifi_sta_ip4_addr_get(&address, &mask, &gateway, &dns);
    printf("Open http://%s\r\n", inet_ntoa(address));
    serve();
}

int main(void)
{
    gpio = bflb_device_get_by_name("gpio");
    bflb_gpio_init(gpio, LAMP, GPIO_OUTPUT | GPIO_SMT_EN | GPIO_DRV_0);
    set_lamp(false);
    return xTaskCreate(lamp, "lamp", 2048, NULL, 5, NULL) != pdPASS;
}
