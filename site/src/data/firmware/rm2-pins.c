#include <stdio.h>
#include "pico/stdlib.h"
#include "pico/cyw43_arch.h"

#define LEFT 0
#define RIGHT 1
#define BUTTON 2

int main(void) {
    stdio_init_all();
    if (cyw43_arch_init()) return 1;
    bool left = true;
    while (true) {
        cyw43_arch_gpio_put(LEFT, left);
        cyw43_arch_gpio_put(RIGHT, !left);
        uint64_t start = time_us_64();
        bool pressed = cyw43_arch_gpio_get(BUTTON);
        unsigned took = time_us_64() - start;
        printf("%s, button %s, read in %u us\n", left ? "left" : "right", pressed ? "down" : "up", took);
        if (!pressed) left = !left;
        sleep_ms(300);
    }
}
