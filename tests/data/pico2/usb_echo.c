#include <ctype.h>
#include <stdio.h>
#include "pico/stdlib.h"

int main(void) {
    stdio_init_all();
    absolute_time_t next = get_absolute_time();
    while (true) {
        int key = getchar_timeout_us(0);
        if (key != PICO_ERROR_TIMEOUT) putchar(toupper(key));
        if (time_reached(next)) {
            puts("tick");
            next = make_timeout_time_ms(200);
        }
    }
}
