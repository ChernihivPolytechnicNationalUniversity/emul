#include <stdbool.h>
#include <stdio.h>
#include <string.h>
#include "FreeRTOS.h"
#include "task.h"
#include "async_event.h"
#include "bflb_uart.h"
#include "lwip/sockets.h"
#include "wifi_mgmr.h"
#include "wifi_mgmr_ext.h"

#define WORDS 4
#define LINES 1000

static void on_wifi(async_input_event_t event, void *unused)
{
    uint32_t address, mask, gateway, dns;
    switch (event->code) {
    case CODE_WIFI_ON_SCAN_DONE: printf("SCANNED %lu\r\n", (unsigned long)wifi_mgmr_sta_scanlist_nums_get()); break;
    case CODE_WIFI_ON_CONNECTED: printf("JOINED\r\n"); break;
    case CODE_WIFI_ON_DISCONNECT: printf("LEFT %u\r\n", (unsigned)wifi_mgmr_sta_info_status_code_get()); break;
    case CODE_WIFI_ON_GOT_IP:
        wifi_sta_ip4_addr_get(&address, &mask, &gateway, &dns);
        printf("ADDRESS %s\r\n", inet_ntoa(address));
        break;
    case CODE_WIFI_ON_AP_STARTED: printf("HOTSPOT ON\r\n"); break;
    case CODE_WIFI_ON_AP_STOPPED: printf("HOTSPOT OFF\r\n"); break;
    case CODE_WIFI_ON_AP_STA_ADD: printf("GUEST IN\r\n"); break;
    case CODE_WIFI_ON_AP_STA_DEL: printf("GUEST OUT\r\n"); break;
    default: break;
    }
}

static void command(char *line)
{
    char *word[WORDS] = { 0 };
    int count = 0;
    for (char *at = strtok(line, " "); at && count < WORDS; at = strtok(NULL, " ")) word[count++] = at;
    if (!count) return;
    int result = -1;
    if (!strcmp(word[0], "scan")) {
        static const wifi_mgmr_scan_params_t everything = { 0 };
        result = wifi_mgmr_sta_scan(&everything);
    } else if (!strcmp(word[0], "join") && word[1]) {
        result = wifi_sta_connect(word[1], word[2], NULL, word[3], 1, 0, 0, 1);
    } else if (!strcmp(word[0], "leave")) {
        result = wifi_sta_disconnect();
    } else if (!strcmp(word[0], "host") && word[1]) {
        wifi_mgmr_ap_params_t hotspot = { .ssid = word[1], .key = word[2], .akm = word[3], .channel = 11, .use_ipcfg = true, .use_dhcpd = true };
        result = wifi_mgmr_ap_start(&hotspot);
    } else if (!strcmp(word[0], "stop")) {
        result = wifi_mgmr_ap_stop();
    }
    printf("%s %d\r\n", word[0], result);
}

static void serve(void *unused)
{
    static char request[1024];
    static char text[80];
    static const char page[] = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nhello from the dock";
    struct sockaddr_in here = { .sin_family = AF_INET, .sin_port = htons(80), .sin_addr.s_addr = INADDR_ANY };
    int server = socket(AF_INET, SOCK_STREAM, 0);
    bind(server, (struct sockaddr *)&here, sizeof(here));
    listen(server, 2);
    for (;;) {
        int client = accept(server, NULL, NULL);
        if (client < 0) continue;
        int length = recv(client, request, sizeof(request) - 1, 0);
        request[length > 0 ? length : 0] = 0;
        if (length > 0) send(client, page, sizeof(page) - 1, 0);
        if (!strncmp(request, "GET /long", 9)) for (int line = 1; line <= LINES; line++) send(client, text, snprintf(text, sizeof(text), "%063d\n", line), 0);
        shutdown(client, SHUT_WR);
        close(client);
    }
}

static void radio(void *unused)
{
    static char line[128];
    size_t used = 0;
    struct bflb_device_s *uart = bflb_device_get_by_name("uart0");
    async_register_event_filter(EV_WIFI, on_wifi, NULL);
    while (!wifi_mgmr_is_ready()) vTaskDelay(pdMS_TO_TICKS(50));
    xTaskCreate(serve, "serve", 1024, NULL, 5, NULL);
    printf("READY\r\n");
    for (;;) {
        int c = bflb_uart_getchar(uart);
        if (c < 0) vTaskDelay(1);
        else if (c == '\r') {
            line[used] = 0;
            used = 0;
            command(line);
        } else if (used < sizeof(line) - 1) line[used++] = c;
    }
}

int main(void)
{
    return xTaskCreate(radio, "radio", 2048, NULL, 5, NULL) != pdPASS;
}
