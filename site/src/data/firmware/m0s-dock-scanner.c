#include <stdio.h>
#include "bflb_gpio.h"
#include "bflb_i2c.h"
#include "bflb_mtimer.h"
#include "board.h"

static bool answers(struct bflb_device_s *i2c, uint8_t address) {
    uint8_t byte = 0;
    struct bflb_i2c_msg_s message = { .addr = address, .flags = I2C_M_READ, .buffer = &byte, .length = 1 };
    return bflb_i2c_transfer(i2c, &message, 1) == 0;
}

int main(void) {
    struct bflb_device_s *gpio = bflb_device_get_by_name("gpio");
    struct bflb_device_s *i2c = bflb_device_get_by_name("i2c0");
    bflb_gpio_init(gpio, GPIO_PIN_16, GPIO_FUNC_I2C0 | GPIO_ALTERNATE | GPIO_PULLUP | GPIO_SMT_EN | GPIO_DRV_1);
    bflb_gpio_init(gpio, GPIO_PIN_17, GPIO_FUNC_I2C0 | GPIO_ALTERNATE | GPIO_PULLUP | GPIO_SMT_EN | GPIO_DRV_1);
    bflb_i2c_init(i2c, 100000);

    while (1) {
        unsigned found = 0;
        for (uint8_t address = 0x08; address < 0x78; address++) {
            if (!answers(i2c, address)) continue;
            printf("0x%02X answers\r\n", address);
            found++;
        }
        printf("%u found\r\n", found);
        bflb_mtimer_delay_ms(2000);
    }
}
