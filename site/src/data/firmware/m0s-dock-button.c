#include <stdio.h>
#include "bflb_gpio.h"
#include "bflb_irq.h"
#include "bflb_mtimer.h"
#include "board.h"

#define BUTTON GPIO_PIN_11
#define LAMP GPIO_PIN_15
#define QUIET_US 20000

static struct bflb_device_s *gpio;
static volatile unsigned edges;
static volatile unsigned presses;
static volatile bool on;

static void on_edge(uint8_t pin) {
    static uint64_t last;
    uint64_t now = bflb_mtimer_get_time_us();
    bool quiet = now - last > QUIET_US;
    bool down = !bflb_gpio_read(gpio, pin);
    last = now;
    edges++;
    if (quiet && down) {
        presses++;
        on = !on;
        if (on) bflb_gpio_set(gpio, LAMP);
        else bflb_gpio_reset(gpio, LAMP);
    }
    bflb_gpio_int_init(gpio, pin, down ? GPIO_INT_TRIG_MODE_SYNC_RISING_EDGE : GPIO_INT_TRIG_MODE_SYNC_FALLING_EDGE);
    bflb_gpio_int_mask(gpio, pin, false);
}

int main(void) {
    gpio = bflb_device_get_by_name("gpio");
    bflb_gpio_init(gpio, LAMP, GPIO_OUTPUT | GPIO_FLOAT | GPIO_DRV_1);
    bflb_gpio_reset(gpio, LAMP);
    bflb_irq_disable(gpio->irq_num);
    bflb_gpio_init(gpio, BUTTON, GPIO_INPUT | GPIO_PULLUP | GPIO_SMT_EN);
    bflb_gpio_int_init(gpio, BUTTON, GPIO_INT_TRIG_MODE_SYNC_FALLING_EDGE);
    bflb_gpio_irq_attach(BUTTON, on_edge);
    bflb_irq_enable(gpio->irq_num);

    while (1) {
        bflb_mtimer_delay_ms(1000);
        printf("contact changes %u, presses %u\r\n", edges, presses);
    }
}
