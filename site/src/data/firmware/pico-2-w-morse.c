#include <ctype.h>
#include <stdio.h>
#include "pico/stdlib.h"
#include "pico/cyw43_arch.h"

#define DOT_MS 100

static const char *const code[26] = {
    ".-", "-...", "-.-.", "-..", ".", "..-.", "--.", "....", "..", ".---", "-.-", ".-..", "--",
    "-.", "---", ".--.", "--.-", ".-.", "...", "-", "..-", "...-", ".--", "-..-", "-.--", "--..",
};

static void send(char letter) {
    printf("%c %s\n", letter, code[letter - 'A']);
    for (const char *mark = code[letter - 'A']; *mark; mark++) {
        cyw43_arch_gpio_put(CYW43_WL_GPIO_LED_PIN, 1);
        sleep_ms(*mark == '-' ? 3 * DOT_MS : DOT_MS);
        cyw43_arch_gpio_put(CYW43_WL_GPIO_LED_PIN, 0);
        sleep_ms(DOT_MS);
    }
    sleep_ms(2 * DOT_MS);
}

int main(void) {
    stdio_init_all();
    if (cyw43_arch_init()) return 1;
    for (const char *c = "SOS"; *c; c++) send(*c);
    while (true) {
        int key = toupper(getchar());
        if (key >= 'A' && key <= 'Z') send((char)key);
        else if (key == ' ') sleep_ms(4 * DOT_MS);
    }
}
