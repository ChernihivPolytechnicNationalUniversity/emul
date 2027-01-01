#include <stdio.h>
#include "pico/stdlib.h"

#define BUTTON 15
#define LAMP 14
#define QUIET_US 20000

static volatile uint32_t edges;
static volatile uint32_t presses;

static void on_edge(uint gpio, uint32_t events) {
    static uint64_t last;
    uint64_t now = time_us_64();
    bool quiet = now - last > QUIET_US;
    last = now;
    edges++;
    if (quiet && !gpio_get(gpio)) {
        presses++;
        gpio_xor_mask(1u << LAMP);
    }
}

int main(void) {
    stdio_init_all();
    gpio_init(LAMP);
    gpio_set_dir(LAMP, GPIO_OUT);
    gpio_init(BUTTON);
    gpio_pull_up(BUTTON);
    gpio_set_irq_enabled_with_callback(BUTTON, GPIO_IRQ_EDGE_FALL | GPIO_IRQ_EDGE_RISE, true, on_edge);

    while (true) {
        sleep_ms(1000);
        printf("contact changes %lu, presses %lu\n", (unsigned long)edges, (unsigned long)presses);
    }
}
