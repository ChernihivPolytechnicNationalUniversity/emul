#include <stdio.h>
#include "pico/stdlib.h"
#include "pico/cyw43_arch.h"

int main(void) {
    stdio_init_all();
    if (cyw43_arch_init()) return 1;

    uint period = 250;
    bool on = false;
    absolute_time_t next = get_absolute_time();
    while (true) {
        if (time_reached(next)) {
            on = !on;
            cyw43_arch_gpio_put(CYW43_WL_GPIO_LED_PIN, on);
            next = make_timeout_time_ms(period);
        }
        int key = getchar_timeout_us(0);
        if (key == '+' && period > 50) period /= 2;
        else if (key == '-' && period < 2000) period *= 2;
        else continue;
        printf("LED changes every %u ms\n", period);
    }
}
