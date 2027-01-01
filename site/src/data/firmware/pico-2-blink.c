#include <stdio.h>
#include "pico/stdlib.h"

int main(void) {
    stdio_init_all();
    gpio_init(PICO_DEFAULT_LED_PIN);
    gpio_set_dir(PICO_DEFAULT_LED_PIN, GPIO_OUT);

    uint period = 250;
    absolute_time_t next = get_absolute_time();
    while (true) {
        if (time_reached(next)) {
            gpio_xor_mask(1u << PICO_DEFAULT_LED_PIN);
            next = make_timeout_time_ms(period);
        }
        int key = getchar_timeout_us(0);
        if (key == '+' && period > 50) period /= 2;
        else if (key == '-' && period < 2000) period *= 2;
        else continue;
        printf("LED changes every %u ms\n", period);
    }
}
