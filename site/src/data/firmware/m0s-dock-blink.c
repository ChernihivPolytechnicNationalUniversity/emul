#include "bflb_gpio.h"
#include "bflb_mtimer.h"
#include "board.h"

#define BOOT GPIO_PIN_2
#define LED_A GPIO_PIN_27
#define LED_B GPIO_PIN_28

int main(void) {
    struct bflb_device_s *gpio = bflb_device_get_by_name("gpio");
    bflb_gpio_init(gpio, BOOT, GPIO_INPUT | GPIO_FLOAT | GPIO_SMT_EN);
    bflb_gpio_init(gpio, LED_A, GPIO_OUTPUT | GPIO_FLOAT | GPIO_DRV_0);
    bflb_gpio_init(gpio, LED_B, GPIO_OUTPUT | GPIO_FLOAT | GPIO_DRV_0);

    while (1) {
        bflb_gpio_reset(gpio, LED_A);
        bflb_gpio_set(gpio, LED_B);
        bflb_mtimer_delay_ms(bflb_gpio_read(gpio, BOOT) ? 100 : 500);
        bflb_gpio_set(gpio, LED_A);
        bflb_gpio_reset(gpio, LED_B);
        bflb_mtimer_delay_ms(bflb_gpio_read(gpio, BOOT) ? 100 : 500);
    }
}
