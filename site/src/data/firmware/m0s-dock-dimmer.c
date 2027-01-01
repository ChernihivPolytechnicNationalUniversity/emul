#include <stdio.h>
#include "bflb_adc.h"
#include "bflb_clock.h"
#include "bflb_gpio.h"
#include "bflb_mtimer.h"
#include "bflb_pwm_v2.h"
#include "board.h"

#define PERIOD 1000

int main(void) {
    struct bflb_device_s *gpio = bflb_device_get_by_name("gpio");
    struct bflb_device_s *adc = bflb_device_get_by_name("adc");
    struct bflb_device_s *pwm = bflb_device_get_by_name("pwm_v2_0");

    bflb_gpio_init(gpio, GPIO_PIN_17, GPIO_FUNC_PWM0 | GPIO_ALTERNATE | GPIO_DRV_1);
    struct bflb_pwm_v2_config_s timer = { .clk_source = BFLB_SYSTEM_XCLK, .clk_div = 40, .period = PERIOD };
    bflb_pwm_v2_feature_control(pwm, PWM_CMD_IO_SEL, PWM_IO_SEL_SINGLE_END);
    bflb_pwm_v2_init(pwm, &timer);
    bflb_pwm_v2_channel_set_threshold(pwm, PWM_CH1, 0, 0);
    bflb_pwm_v2_channel_positive_start(pwm, PWM_CH1);
    bflb_pwm_v2_start(pwm);

    bflb_gpio_init(gpio, GPIO_PIN_13, GPIO_ANALOG | GPIO_DRV_0);
    struct bflb_adc_config_s config = {
        .clk_div = ADC_CLK_DIV_32, .continuous_conv_mode = true,
        .resolution = ADC_RESOLUTION_12B, .vref = ADC_VREF_3P2V,
    };
    struct bflb_adc_channel_s channel = { .pos_chan = ADC_CHANNEL_5, .neg_chan = ADC_CHANNEL_GND };
    bflb_adc_init(adc, &config);
    bflb_adc_channel_config(adc, &channel, 1);

    for (unsigned n = 0;; n++) {
        bflb_adc_start_conversion(adc);
        while (!bflb_adc_get_count(adc)) {}
        bflb_adc_stop_conversion(adc);
        unsigned code = 0;
        while (bflb_adc_get_count(adc)) code = (bflb_adc_read_raw(adc) >> 4) & 4095;

        unsigned high = code * PERIOD / 4095;
        bflb_pwm_v2_channel_set_threshold(pwm, PWM_CH1, 0, high);
        if (n % 25 == 0) printf("code %u, LED on %u of %u us\r\n", code, high, PERIOD);
        bflb_mtimer_delay_ms(20);
    }
}
