#include <stdio.h>
#include "hardware/gpio.h"
#include "pico/stdlib.h"

#define SWCLK 2
#define SWDIO 3

enum { DP = 0, AP = 1 };
enum { OK = 1, WAIT = 2 };
enum { ABORT = 0, DPIDR = 0, CTRL_STAT = 4, SELECT = 8, RDBUFF = 12 };
enum { ARM_PORT = 0x2000, RISCV_PORT = 0xa000 };
enum { CSW = 0xd00, TAR = 0xd04, DRW = 0xd0c };
enum { DATA0 = 0x04, DMCONTROL = 0x10, DMSTATUS = 0x11, ABSTRACTCS = 0x16, COMMAND = 0x17, PROGBUF0 = 0x20, PROGBUF1 = 0x21, SBCS = 0x38, SBADDRESS0 = 0x39, SBDATA0 = 0x3c };

enum { CPUID = 0xe000ed00, AIRCR = 0xe000ed0c, DHCSR = 0xe000edf0, DCRSR = 0xe000edf4, DCRDR = 0xe000edf8, DEMCR = 0xe000edfc };
enum { RESETS_CLEAR = 0x40023000, GPIO25_CTRL = 0x400280cc, PAD25 = 0x40038068, SIO = 0xd0000000, SRAM = 0x20000000 };

static uint32_t selected = ~0u;
static uint32_t port = RISCV_PORT;

static void half(void) {
    busy_wait_at_least_cycles(20);
}

static void put(uint32_t value, int bits) {
    for (int n = 0; n < bits; n++) {
        gpio_put(SWDIO, value >> n & 1);
        half();
        gpio_put(SWCLK, 1);
        half();
        gpio_put(SWCLK, 0);
    }
}

static uint32_t get(int bits) {
    uint32_t value = 0;
    for (int n = 0; n < bits; n++) {
        half();
        value |= (uint32_t)gpio_get(SWDIO) << n;
        gpio_put(SWCLK, 1);
        half();
        gpio_put(SWCLK, 0);
    }
    return value;
}

static int transfer(int port, bool read, int reg, uint32_t *value) {
    uint32_t request = port | read << 1 | (reg & 12);
    int ack;
    do {
        put(1 | request << 1 | __builtin_parity(request) << 5 | 1 << 7, 8);
        gpio_set_dir(SWDIO, GPIO_IN);
        get(1);
        ack = get(3);
        if (ack == OK && read) {
            *value = get(32);
            if (get(1) != __builtin_parity(*value)) ack = 0;
        }
        get(1);
        gpio_set_dir(SWDIO, GPIO_OUT);
        if (ack == OK && !read) {
            put(*value, 32);
            put(__builtin_parity(*value), 1);
        }
    } while (ack == WAIT);
    put(0, 8);
    if (ack != OK) {
        printf("no answer: %d\n", ack);
        while (true) tight_loop_contents();
    }
    return ack;
}

static uint32_t read(int port, int reg) {
    uint32_t value;
    transfer(port, true, reg, &value);
    return value;
}

static void write(int port, int reg, uint32_t value) {
    transfer(port, false, reg, &value);
}

static void ap_select(uint32_t addr) {
    if (selected != (addr & ~15u)) write(DP, SELECT, selected = addr & ~15u);
}

static uint32_t ap_read(uint32_t addr) {
    ap_select(addr);
    read(AP, addr);
    return read(DP, RDBUFF);
}

static void poke(uint32_t addr, uint32_t value) {
    ap_select(port | TAR);
    write(AP, TAR, addr);
    write(AP, DRW, value);
}

static uint32_t peek(uint32_t addr) {
    ap_select(port | TAR);
    write(AP, TAR, addr);
    return ap_read(port | DRW);
}

static void dm_write(int reg, uint32_t value) {
    poke(reg * 4, value);
}

static uint32_t dm_read(int reg) {
    return peek(reg * 4);
}

static uint32_t core_read(int reg) {
    poke(DCRSR, reg);
    while (!(peek(DHCSR) & 1 << 16)) tight_loop_contents();
    return peek(DCRDR);
}

static void core_write(int reg, uint32_t value) {
    poke(DCRDR, value);
    poke(DCRSR, 1 << 16 | reg);
    while (!(peek(DHCSR) & 1 << 16)) tight_loop_contents();
}

static void wait_halted(void) {
    while (!(peek(DHCSR) & 1 << 17)) tight_loop_contents();
}

static void blink_from_ram(void) {
    static const uint16_t code[] = {0x6281, 0x0013, 0x3b01, 0xd1fd, 0xe7fa, 0xbf00};
    poke(RESETS_CLEAR, 1 << 6 | 1 << 9);
    poke(PAD25, 0x56);
    poke(GPIO25_CTRL, 5);
    poke(SIO + 0x38, 1 << 25);
    for (int n = 0; n < 6; n += 2) poke(SRAM + 2 * n, code[n] | code[n + 1] << 16);
    core_write(0, SIO);
    core_write(1, 1 << 25);
    core_write(2, 400000);
    core_write(13, SRAM + 0x2000);
    core_write(15, SRAM);
    core_write(16, 1 << 24);
    poke(DHCSR, 0xa05f0001);
    printf("blinks from RAM\n");
}

static void debug_arm(void) {
    printf("cpuid %08lx\n", peek(CPUID));
    poke(DHCSR, 0xa05f0003);
    wait_halted();
    printf("halted\n");
    printf("pc %08lx\n", core_read(15));
    bool empty = peek(0x10000000) == ~0u;
    printf("word at 20000100 %08lx\n", peek(0x20000100));
    if (empty) return blink_from_ram();
    sleep_ms(700);
    poke(DHCSR, 0xa05f0001);
    printf("resumed\n");
    sleep_ms(1200);
    poke(DEMCR, 1);
    poke(AIRCR, 0x05fa0004);
    wait_halted();
    printf("reset, pc %08lx\n", core_read(15));
    poke(DEMCR, 0);
    poke(DHCSR, 0xa05f0000);
    printf("let go\n");
}

static uint32_t read_csr(int csr) {
    dm_write(PROGBUF0, csr << 20 | 2 << 12 | 10 << 7 | 0x73);
    dm_write(PROGBUF1, 0x00100073);
    dm_write(COMMAND, 2 << 20 | 1 << 17 | 0x100a);
    uint32_t kept = dm_read(DATA0);
    dm_write(COMMAND, 1 << 18);
    dm_write(COMMAND, 2 << 20 | 1 << 17 | 0x100a);
    uint32_t value = dm_read(DATA0);
    dm_write(DATA0, kept);
    dm_write(COMMAND, 2 << 20 | 1 << 17 | 1 << 16 | 0x100a);
    return value;
}

static uint32_t read_word(uint32_t addr) {
    dm_write(SBCS, 1 << 20 | 2 << 17);
    dm_write(SBADDRESS0, addr);
    return dm_read(SBDATA0);
}

int main(void) {
    static const uint32_t alert[] = {0x6209f392, 0x86852d95, 0xe3ddafe9, 0x19bc0ea2};
    stdio_init_all();
    gpio_init(SWCLK);
    gpio_init(SWDIO);
    gpio_pull_up(SWDIO);
    gpio_set_dir(SWCLK, GPIO_OUT);
    gpio_set_dir(SWDIO, GPIO_OUT);
    sleep_ms(400);

    put(0xff, 8);
    for (int n = 0; n < 4; n++) put(alert[n], 32);
    put(0x1a0, 12);
    put(~0u, 32);
    put(~0u, 24);
    put(0, 2);
    printf("DPIDR %08lx\n", read(DP, DPIDR));
    write(DP, ABORT, 0x1e);
    write(DP, SELECT, 0);
    write(DP, CTRL_STAT, 0x50000000);
    while ((read(DP, CTRL_STAT) & 0xa0000000) != 0xa0000000) tight_loop_contents();
    if (ap_read(0) & 1) port = ARM_PORT;
    ap_select(port | CSW);
    write(AP, CSW, port == ARM_PORT ? 0x03000002 : 0x30000002);
    if (port == ARM_PORT) {
        debug_arm();
        while (true) tight_loop_contents();
    }

    dm_write(DMCONTROL, 1);
    printf("debug module version %lu\n", dm_read(DMSTATUS) & 15);
    dm_write(DMCONTROL, 0x80000001);
    while (!(dm_read(DMSTATUS) & 1 << 9)) tight_loop_contents();
    dm_write(DMCONTROL, 1);
    printf("halted\n");
    printf("pc %08lx\n", read_csr(0x7b1));
    printf("word at 20000100 %08lx\n", read_word(0x20000100));
    sleep_ms(700);
    dm_write(DMCONTROL, 0x40000001);
    while (!(dm_read(DMSTATUS) & 1 << 17)) tight_loop_contents();
    dm_write(DMCONTROL, 0);
    printf("resumed\n");
    while (true) tight_loop_contents();
}
