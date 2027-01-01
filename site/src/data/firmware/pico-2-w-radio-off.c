#include <stdio.h>
#include "pico/stdlib.h"
#include "pico/cyw43_arch.h"

#define LAMP 16

static bool blink(repeating_timer_t *timer) {
    gpio_xor_mask(1u << LAMP);
    return true;
}

int main(void) {
    stdio_init_all();
    gpio_init(LAMP);
    gpio_set_dir(LAMP, GPIO_OUT);
    repeating_timer_t timer;
    add_repeating_timer_ms(250, blink, NULL, &timer);

    while (true) {
        absolute_time_t from = get_absolute_time();
        if (cyw43_arch_init()) return 1;
        cyw43_arch_gpio_put(CYW43_WL_GPIO_LED_PIN, 1);
        printf("radio chip on after %lld ms\n", absolute_time_diff_us(from, get_absolute_time()) / 1000);
        sleep_ms(2000);
        cyw43_arch_deinit();
        printf("radio chip off\n");
        sleep_ms(2000);
    }
}
