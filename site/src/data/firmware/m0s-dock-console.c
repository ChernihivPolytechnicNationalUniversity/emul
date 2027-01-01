#include <stdio.h>
#include "bflb_gpio.h"
#include "bflb_mtimer.h"
#include "bflb_uart.h"
#include "board.h"

int main(void) {
    struct bflb_device_s *gpio = bflb_device_get_by_name("gpio");
    struct bflb_device_s *uart = bflb_device_get_by_name("uart0");
    bflb_gpio_init(gpio, GPIO_PIN_27, GPIO_OUTPUT | GPIO_FLOAT | GPIO_DRV_0);
    bflb_gpio_set(gpio, GPIO_PIN_27);

    printf("Type 1, 0 or t\r\n");
    while (1) {
        int key = bflb_uart_getchar(uart);
        if (key == '1') {
            bflb_gpio_reset(gpio, GPIO_PIN_27);
            printf("LED on\r\n");
        } else if (key == '0') {
            bflb_gpio_set(gpio, GPIO_PIN_27);
            printf("LED off\r\n");
        } else if (key == 't') {
            printf("%u ms since the start\r\n", (unsigned)bflb_mtimer_get_time_ms());
        }
    }
}
