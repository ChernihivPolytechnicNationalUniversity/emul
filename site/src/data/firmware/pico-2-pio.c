#include "hardware/clocks.h"
#include "hardware/pio.h"
#include "hardware/sync.h"
#include "pico/stdlib.h"

#define FIRST_LAMP 2
#define LAMPS 3
#define TICKS_PER_SECOND 10000

int main(void) {
    uint16_t code[] = {
        pio_encode_pull(false, true),
        pio_encode_out(pio_y, 32),
        pio_encode_mov(pio_x, pio_y),
        pio_encode_set(pio_pins, 1),
        pio_encode_jmp_x_dec(4),
        pio_encode_mov(pio_x, pio_y),
        pio_encode_set(pio_pins, 0),
        pio_encode_jmp_x_dec(7),
    };
    struct pio_program program = { .instructions = code, .length = 8, .origin = -1 };
    uint offset = pio_add_program(pio0, &program);

    for (uint i = 0; i < LAMPS; i++) {
        uint pin = FIRST_LAMP + i;
        pio_gpio_init(pio0, pin);
        pio_sm_set_consecutive_pindirs(pio0, i, pin, 1, true);

        pio_sm_config config = pio_get_default_sm_config();
        sm_config_set_wrap(&config, offset + 2, offset + 7);
        sm_config_set_set_pins(&config, pin, 1);
        sm_config_set_clkdiv(&config, (float)clock_get_hz(clk_sys) / TICKS_PER_SECOND);
        pio_sm_init(pio0, i, offset, &config);
        pio_sm_put(pio0, i, TICKS_PER_SECOND / (2 * (i + 1)) - 3);
    }
    pio_enable_sm_mask_in_sync(pio0, (1u << LAMPS) - 1);

    while (true) __wfi();
}
