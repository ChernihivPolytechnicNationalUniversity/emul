#include <stdio.h>
#include "hardware/adc.h"
#include "hardware/pwm.h"
#include "pico/stdlib.h"

#define KNOB 26
#define LAMP 16
#define TOP 4095

int main(void) {
    stdio_init_all();
    adc_init();
    adc_gpio_init(KNOB);
    adc_select_input(0);

    gpio_set_function(LAMP, GPIO_FUNC_PWM);
    uint slice = pwm_gpio_to_slice_num(LAMP);
    pwm_set_wrap(slice, TOP);
    pwm_set_clkdiv(slice, 16.0f);
    pwm_set_enabled(slice, true);

    for (uint n = 0;; n++) {
        uint16_t code = adc_read();
        pwm_set_gpio_level(LAMP, code);
        if (n % 50 == 0) printf("code %4u, %4u mV, duty %3u%%\n", code, code * 3300u / 4096u, code * 100u / TOP);
        sleep_ms(10);
    }
}
