#include <string.h>
#include "pico/stdlib.h"
#include "pico/cyw43_arch.h"
#include "cyw43.h"
#include "hardware/adc.h"

enum { COMMAND = 1, DATA = 2, EVENT = 4 };
enum { NAME = 3, TEMPERATURE = 6, LAST = 7 };
static const char name[] = "Pico thermometer";
static uint8_t out[64] __attribute__((aligned(4)));
static uint8_t in[300] __attribute__((aligned(4)));
static uint16_t notify, phone;

void cyw43_bluetooth_hci_process(void) {}
bool btstack_cyw43_init(async_context_t *context) { return true; }
void btstack_cyw43_deinit(async_context_t *context) {}

static void send(uint8_t type, int size) {
    out[3] = type;
    cyw43_thread_enter();
    cyw43_bluetooth_hci_write(out, size + 4);
    cyw43_thread_exit();
}

static void command(uint16_t code, const void *data, uint8_t size) {
    out[4] = code;
    out[5] = code >> 8;
    out[6] = size;
    memcpy(out + 7, data, size);
    send(COMMAND, 3 + size);
}

static void advertise(int step) {
    static const uint8_t events[8] = { 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x3f };
    static const uint8_t how[15] = { 160, 0, 160, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 0 };
    uint8_t advert[32] = { 3 + 2 + sizeof(name) - 1, 2, 1, 6, sizeof(name), 9 };
    memcpy(advert + 6, name, sizeof(name) - 1);
    if (step == 0) command(0x0c03, NULL, 0);
    else if (step == 1) command(0x0c01, events, sizeof(events));
    else if (step == 2) command(0x2006, how, sizeof(how));
    else if (step == 3) command(0x2008, advert, sizeof(advert));
    else if (step == 4) command(0x200a, "\1", 1);
}

static int value_of(uint16_t handle, uint8_t *to) {
    static const uint8_t name_is[] = { 2, NAME, 0, 0x00, 0x2a };
    static const uint8_t temperature_is[] = { 0x12, TEMPERATURE, 0, 0x6e, 0x2a };
    uint16_t now = handle == TEMPERATURE ? adc_read() * 5000 / 4095 : notify;
    switch (handle) {
    case 1: memcpy(to, "\x00\x18", 2); return 2;
    case 2: memcpy(to, name_is, 5); return 5;
    case NAME: memcpy(to, name, sizeof(name) - 1); return sizeof(name) - 1;
    case 4: memcpy(to, "\x1a\x18", 2); return 2;
    case 5: memcpy(to, temperature_is, 5); return 5;
    default: memcpy(to, &now, 2); return 2;
    }
}

static uint16_t type_of(uint16_t handle) {
    static const uint16_t types[] = { 0, 0x2800, 0x2803, 0x2a00, 0x2800, 0x2803, 0x2a6e, 0x2902 };
    return types[handle];
}

static int answer(const uint8_t *ask, uint8_t *to) {
    uint16_t from = ask[1] | ask[2] << 8, until = ask[3] | ask[4] << 8, type = ask[5] | ask[6] << 8;
    if (until > LAST) until = LAST;
    if (ask[0] == 0x02) return memcpy(to, "\x03\x17\x00", 3), 3;
    if (ask[0] == 0x0a && from && from <= LAST) return to[0] = 0x0b, 1 + value_of(from, to + 1);
    if (ask[0] == 0x12 && from == LAST) return notify = ask[3], to[0] = 0x13, 1;
    if (ask[0] == 0x10 || ask[0] == 0x08 || ask[0] == 0x04)
        for (uint16_t handle = from; handle && handle <= until; handle++) {
            if (ask[0] != 0x04 && type_of(handle) != type) continue;
            int at = 2;
            to[0] = ask[0] + 1;
            to[at++] = handle;
            to[at++] = 0;
            if (ask[0] == 0x10) to[at++] = handle == 1 ? 3 : LAST, to[at++] = 0;
            if (ask[0] == 0x04) to[at++] = type_of(handle), to[at++] = type_of(handle) >> 8;
            else at += value_of(handle, to + at);
            to[1] = ask[0] == 0x04 ? 1 : at - 2;
            return at;
        }
    to[0] = 1;
    to[1] = ask[0];
    to[2] = from;
    to[3] = from >> 8;
    to[4] = ask[0] == 0x10 || ask[0] == 0x08 || ask[0] == 0x04 ? 0x0a : 0x06;
    return 5;
}

int main(void) {
    int step = 0;
    adc_init();
    adc_gpio_init(26);
    cyw43_arch_init();
    cyw43_bluetooth_hci_init();
    advertise(step++);
    for (;;) {
        uint32_t size = 0;
        cyw43_thread_enter();
        int error = cyw43_bluetooth_hci_read(in, sizeof(in), &size);
        cyw43_thread_exit();
        if (error || !size) {
            sleep_ms(10);
            continue;
        }
        const uint8_t *p = in + 4;
        if (in[3] == EVENT && p[0] == 0x0e && step < 5) advertise(step++);
        else if (in[3] == EVENT && p[0] == 0x3e && p[2] == 1) phone = p[4] | p[5] << 8;
        else if (in[3] == EVENT && p[0] == 0x05) advertise(4);
        else if (in[3] == DATA && p[6] == 4) {
            int length = answer(p + 8, out + 12);
            uint8_t head[8] = { phone, phone >> 8 & 15, length + 4, 0, length, 0, 4, 0 };
            memcpy(out + 4, head, 8);
            send(DATA, 8 + length);
        }
    }
}
