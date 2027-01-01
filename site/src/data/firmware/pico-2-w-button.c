#include <stdio.h>
#include "pico/stdlib.h"
#include "pico/cyw43_arch.h"

#define BUTTON 15
#define QUIET_US 20000

static volatile uint presses;
static uint64_t last_edge;

static void on_edge(uint pin, uint32_t events) {
    uint64_t now = time_us_64();
    if ((events & GPIO_IRQ_EDGE_FALL) && now - last_edge > QUIET_US) presses++;
    last_edge = now;
}

int main(void) {
    stdio_init_all();
    if (cyw43_arch_init()) return 1;
    cyw43_arch_gpio_put(CYW43_WL_GPIO_LED_PIN, 0);
    gpio_init(BUTTON);
    gpio_pull_up(BUTTON);
    gpio_set_irq_enabled_with_callback(BUTTON, GPIO_IRQ_EDGE_FALL | GPIO_IRQ_EDGE_RISE, true, on_edge);

    uint shown = 0;
    while (true) {
        if (shown == presses) {
            sleep_ms(1);
            continue;
        }
        shown = presses;
        cyw43_arch_gpio_put(CYW43_WL_GPIO_LED_PIN, shown & 1);
        printf("press %u, LED %s\n", shown, shown & 1 ? "on" : "off");
    }
}
