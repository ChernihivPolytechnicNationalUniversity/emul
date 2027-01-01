#include <stdio.h>
#include "pico/stdlib.h"
#include "pico/cyw43_arch.h"

int main(void) {
    stdio_init_all();
    int err = cyw43_arch_init();
    if (!err) err = cyw43_gpio_set(&cyw43_state, 0, false);
    if (err) {
        printf("init error %d\n", err);
        return 1;
    }
    uint8_t mac[6];
    cyw43_hal_get_mac(0, mac);
    printf("mac %02x:%02x:%02x\n", mac[0], mac[1], mac[2]);
    for (unsigned phase = 0; phase < 5; phase++) {
        bool input = false;
        cyw43_gpio_set(&cyw43_state, 0, phase & 1);
        cyw43_gpio_set(&cyw43_state, 1, phase & 2);
        cyw43_gpio_get(&cyw43_state, 2, &input);
        printf("phase %u GPIO2 %d\n", phase & 3, input);
        sleep_ms(250);
    }
    while (true) sleep_ms(1000);
}
