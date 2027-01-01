#include <stdio.h>
#include "pico/multicore.h"
#include "pico/stdlib.h"

#define LAMP0 14
#define LAMP1 15

static void core1_main(void) {
    gpio_init(LAMP1);
    gpio_set_dir(LAMP1, GPIO_OUT);
    while (true) {
        uint32_t limit = multicore_fifo_pop_blocking();
        gpio_put(LAMP1, true);
        uint32_t found = 0;
        for (uint32_t n = 2; n < limit; n++) {
            bool prime = true;
            for (uint32_t d = 2; d * d <= n && prime; d++) prime = n % d != 0;
            found += prime;
        }
        gpio_put(LAMP1, false);
        multicore_fifo_push_blocking(found);
    }
}

int main(void) {
    stdio_init_all();
    gpio_init(LAMP0);
    gpio_set_dir(LAMP0, GPIO_OUT);
    multicore_launch_core1(core1_main);

    while (true) {
        uint32_t start = time_us_32();
        multicore_fifo_push_blocking(60000);
        while (!multicore_fifo_rvalid()) {
            gpio_xor_mask(1u << LAMP0);
            sleep_ms(50);
        }
        uint32_t primes = multicore_fifo_pop_blocking();
        printf("core 1 found %lu primes in %lu ms\n", (unsigned long)primes, (unsigned long)(time_us_32() - start) / 1000);
        gpio_put(LAMP0, false);
        sleep_ms(500);
    }
}
