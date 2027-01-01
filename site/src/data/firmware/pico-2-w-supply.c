#include <stdio.h>
#include "pico/stdlib.h"
#include "pico/cyw43_arch.h"
#include "hardware/adc.h"

static uint vsys_mv(void) {
    cyw43_thread_enter();
    adc_gpio_init(PICO_VSYS_PIN);
    adc_select_input(PICO_VSYS_PIN - ADC_BASE_PIN);
    sleep_us(50);
    uint32_t code = adc_read();
    cyw43_thread_exit();
    return code * 3 * 3300 / 4096;
}

int main(void) {
    stdio_init_all();
    adc_init();
    if (cyw43_arch_init()) return 1;

    while (true) {
        bool usb = cyw43_arch_gpio_get(CYW43_WL_GPIO_VBUS_PIN);
        printf("%s, VSYS %u mV\n", usb ? "USB" : "battery", vsys_mv());
        cyw43_arch_gpio_put(CYW43_WL_GPIO_LED_PIN, 1);
        sleep_ms(usb ? 450 : 50);
        cyw43_arch_gpio_put(CYW43_WL_GPIO_LED_PIN, usb);
        sleep_ms(usb ? 50 : 450);
    }
}
